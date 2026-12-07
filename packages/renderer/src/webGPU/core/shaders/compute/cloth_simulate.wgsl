// Bone cloth: one workgroup steps one character's chains (renderer/compute/cloth/ClothStage).
//
// Everything is in the character's model space. Particles are ordered by depth, so a level (the
// particles of one depth) is a contiguous range that reads only the level above it: a level
// moves in parallel, and a barrier separates it from the next. Level 0 holds the anchored roots.
//
// Per frame: carry the particles along with the share of the character's own movement they do
// not lag behind, then N substeps of predict / constrain level by level / derive velocity, then
// one world matrix per particle: its simulated position, and its animated rotation turned so its
// bone points at its simulated children.

const WORKGROUP = 256u;
// Stiffnesses and drags are given per 1/90 s step and converted to the substep length
const REFERENCE_RATE = 90.0;
// Gusts per second the wind's speed varies with
const GUST_RATE = 0.8;

fn anim_pos(i: u32) -> vec3f {
  return anim[i][3].xyz;
}

// Collider `index` `along` the frame (0: last frame, 1: this frame)
fn collider_at(index: u32, along: f32) -> Collider {
  var c = colliders[index];
  let previous = colliders[frame_step.collider_count + index];
  c.a = mix(previous.a, c.a, along);
  c.b = mix(previous.b, c.b, along);
  if c.shape == SHAPE_PLANE {
    c.b = vec4f(normalize(c.b.xyz), 0.0);
  }
  return c;
}

// The air around particle i, in model space: the scene's wind scaled by the chain's influence,
// its speed varied by gusts that the chain's particles share as far as it synchronizes them
fn air_velocity(i: u32, cloth: Cloth) -> vec3f {
  let wind = quat_rotate(frame_step.world_to_model, frame_step.wind.xyz) * cloth.wind_influence;
  if dot(wind, wind) < 1e-12 {
    return vec3f(0.0);
  }
  let t = frame_step.wind.w * GUST_RATE;
  let shared_gust = noise_2d(vec2f(t, 0.0));
  let own_gust = noise_2d(vec2f(t, 17.0 + f32(i) * 3.7));
  let gust = mix(own_gust, shared_gust, cloth.wind_synchronization) * 2.0 - 1.0;
  return wind * max(1.0 + cloth.wind_random_scale * gust, 0.0);
}

fn level_start(level: u32) -> u32 {
  return indices[level];
}

@compute @workgroup_size(WORKGROUP)
fn simulate(@builtin(local_invocation_index) lid: u32) {
  let n = frame_step.particle_count;
  let h = frame_step.dt / f32(frame_step.substeps);
  let rate = h * REFERENCE_RATE;

  // Carry along: a particle lags behind `world_move` of the character's movement (and
  // `world_rotation` of its turn), up to the chain's speed limits; the rest it moves with
  for (var i = lid; i < n; i += WORKGROUP) {
    let a = anim_pos(i);
    if frame_step.reset != 0u {
      state[i].pos = vec4f(a, 0.0);
      state[i].vel = vec4f(0.0);
      state[i].prev_anim = vec4f(a, 0.0);
      continue;
    }
    let p = particles[i];
    let cloth = cloths[p.cloth];
    var q = frame_step.inertia_rotation;
    let angle = 2.0 * atan2(length(q.xyz), q.w);
    let max_angle = cloth.max_rotation_speed * frame_step.dt;
    if angle > max_angle {
      q = quat_scale(q, max_angle / angle);
    }
    var t = frame_step.inertia_translation;
    let max_move = cloth.max_move_speed * frame_step.dt;
    let moved = length(t);
    if moved > max_move {
      t *= max_move / moved;
    }
    let turn = quat_scale(q, p.world_rotation);
    state[i].pos = vec4f(quat_rotate(turn, state[i].pos.xyz) + t * p.world_move, 0.0);
    state[i].vel = vec4f(quat_rotate(turn, state[i].vel.xyz), 0.0);
  }
  storageBarrier();

  for (var s = 0u; s < frame_step.substeps; s++) {
    let along = f32(s + 1u) / f32(frame_step.substeps);

    // Predict: anchors follow their animation across the frame, the rest fall and coast
    for (var i = lid; i < n; i += WORKGROUP) {
      let p = particles[i];
      let pos = state[i].pos.xyz;
      state[i].prev_pos = vec4f(pos, 0.0);
      state[i].contact = vec4f(0.0);
      if p.parent < 0 {
        state[i].pos = vec4f(mix(state[i].prev_anim.xyz, anim_pos(i), along), 0.0);
        state[i].delta = vec4f(0.0, 0.0, 0.0, 1.0);
        continue;
      }
      let cloth = cloths[p.cloth];
      let gravity = quat_rotate(frame_step.world_to_model, cloth.gravity_dir) * p.gravity;
      // The restore is a spring toward the animated shape; its critical damping takes the
      // deviation from the animated motion out instead of letting it ring
      let restore = 1.0 - pow(max(1.0 - p.restore, 0.0), rate);
      let damping = min(2.0 * sqrt(restore), 1.0);
      let animated_velocity = (anim_pos(i) - state[i].prev_anim.xyz) / max(frame_step.dt, 1e-6);
      var v = state[i].vel.xyz;
      v = mix(v, animated_velocity, damping);
      // Drag relaxes the velocity toward the air's, still air or wind
      let air = air_velocity(i, cloth);
      v = air + (v + gravity * h - air) * pow(max(1.0 - p.drag, 0.0), rate);
      let speed = length(v);
      if speed > cloth.max_velocity {
        v *= cloth.max_velocity / speed;
      }
      state[i].pos = vec4f(pos + v * h, 0.0);
    }
    storageBarrier();

    // Constrain, one level at a time
    for (var level = 1u; level < frame_step.level_count; level++) {
      let first = level_start(level);
      let count = level_start(level + 1u) - first;
      for (var k = lid; k < count; k += WORKGROUP) {
        let i = first + k;
        let p = particles[i];
        let cloth = cloths[p.cloth];
        let parent = u32(p.parent);
        let pp = state[parent].pos.xyz;
        // The animated bone carried by however far its parent bone has turned from its own
        // animated direction: restore and angle limit act on the bend at this joint, so a stiff
        // chain swings whole from its root instead of kinking where the motion reaches it
        let parent_turn = state[parent].delta;
        let rest = quat_rotate(parent_turn, anim_pos(i) - anim_pos(parent));
        let rest_length = length(rest);
        var pos = state[i].pos.xyz;

        // Back toward the animated shape, hung from where the parent is now
        let restore = 1.0 - pow(max(1.0 - p.restore, 0.0), rate);
        pos += (pp + rest - pos) * restore;

        // No farther from the animated direction than the chain allows
        var d = pos - pp;
        if p.clamp_angle >= 0.0 && rest_length > 1e-6 {
          let rest_dir = rest / rest_length;
          let len = length(d);
          if len > 1e-7 {
            let dir = d / len;
            let cos_angle = dot(dir, rest_dir);
            if cos_angle < cos(p.clamp_angle) {
              var side = dir - rest_dir * cos_angle;
              let side_len = length(side);
              side = select(vec3f(0.0), side / side_len, side_len > 1e-7);
              d = (rest_dir * cos(p.clamp_angle) + side * sin(p.clamp_angle)) * len;
            }
          }
        }

        // The bone keeps its length: back to its rest length by the chain's stiffness, and
        // never outside the chain's ratio limits whatever the stiffness
        let len = length(d);
        if len > 1e-7 {
          let stiffness = 1.0 - pow(max(1.0 - p.stiffness, 0.0), rate);
          let target_length = clamp(
            mix(len, rest_length, stiffness),
            rest_length * cloth.clamp_min,
            rest_length * cloth.clamp_max,
          );
          d *= target_length / len;
        }
        pos = pp + d;

        var contact = 0.0;
        for (var c = 0u; c < cloth.collider_count; c++) {
          let collider = collider_at(indices[frame_step.colliders_offset + cloth.collider_start + c], along);
          // The overlap the garment is authored with is its shape, not a contact
          let slack = (p.slack_start + c) * 2u;
          let push = collide(pos, p.radius - collider_slack[slack], collider);
          pos += push;
          // The bone between the joints too: a limb thinner than the joint spacing would
          // otherwise pass between two particles that each stay clear of it
          let bone_slack = collider_slack[slack + 1u];
          let swing = collide_edge(
            pp,
            particles[parent].radius - bone_slack,
            pos,
            p.radius - bone_slack,
            collider,
          );
          if dot(swing, swing) > 0.0 {
            let bone_length = length(pos - pp);
            pos = pp + normalize(pos + swing - pp) * bone_length;
          }
          contact = max(contact, select(0.0, 1.0, dot(push, push) + dot(swing, swing) > 0.0));
        }
        state[i].pos = vec4f(pos, 0.0);
        state[i].contact = vec4f(contact * cloth.friction);
        // This bone's turn from its animated direction, for its children
        var turn = parent_turn;
        let bone = pos - pp;
        if rest_length > 1e-6 && dot(bone, bone) > 1e-12 {
          turn = quat_mul(quat_between(rest / rest_length, normalize(bone)), parent_turn);
        }
        state[i].delta = turn;
      }
      storageBarrier();
    }

    for (var i = lid; i < n; i += WORKGROUP) {
      if particles[i].parent < 0 {
        state[i].vel = vec4f(0.0);
        continue;
      }
      let v = (state[i].pos.xyz - state[i].prev_pos.xyz) / h;
      state[i].vel = vec4f(v * (1.0 - state[i].contact.x), 0.0);
    }
    storageBarrier();
  }

  // Each bone turns to point at its simulated children: the rotation from its animated
  // child directions to its simulated ones, averaged over its children where the chain asks
  for (var i = lid; i < n; i += WORKGROUP) {
    let p = particles[i];
    state[i].prev_anim = vec4f(anim_pos(i), 0.0);
    var delta = vec4f(0.0, 0.0, 0.0, 1.0);
    let count = select(min(p.child_count, 1u), p.child_count, cloths[p.cloth].average_rotation != 0u);
    if count > 0u {
      var sum = vec4f(0.0);
      for (var c = 0u; c < count; c++) {
        let child = indices[frame_step.children_offset + p.child_start + c];
        let animated = anim_pos(child) - anim_pos(i);
        let simulated = state[child].pos.xyz - state[i].pos.xyz;
        if dot(animated, animated) > 1e-12 && dot(simulated, simulated) > 1e-12 {
          var q = quat_between(normalize(animated), normalize(simulated));
          if dot(q, sum) < 0.0 {
            q = -q;
          }
          sum += q;
        }
      }
      if dot(sum, sum) > 1e-12 {
        delta = normalize(sum);
      }
    }
    state[i].delta = delta;
  }
  storageBarrier();

  for (var i = lid; i < n; i += WORKGROUP) {
    let p = particles[i];
    var delta = state[i].delta;
    // A tip turns with its parent
    if p.child_count == 0u && p.parent >= 0 {
      delta = state[u32(p.parent)].delta;
    }
    let share = frame_step.weight * cloths[p.cloth].blend_weight;
    let turn = quat_scale(select(delta, -delta, delta.w < 0.0), share);
    let a = anim[i];
    let basis = quat_to_mat3(turn) * mat3x3f(a[0].xyz, a[1].xyz, a[2].xyz);
    let position = mix(anim_pos(i), state[i].pos.xyz, share);
    out_world[i] = mat4x4f(
      vec4f(basis[0], 0.0),
      vec4f(basis[1], 0.0),
      vec4f(basis[2], 0.0),
      vec4f(position, 1.0),
    );
  }
}
