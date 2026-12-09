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
//
// The restore and the bone length are XPBD constraints, one projection per substep: their data
// gives the share of the error corrected in one reference step, which fixes a compliance, so a
// constraint is the same spring whatever the substep length. The restore's spring is damped only
// in the particle's deviation from its animated motion, by the frame's swing damping ratio: below
// 1 the cloth lags behind the body's own motion and swings back past it.
//
// The level pass is one-way: a bone follows its parent and never moves it, so a limb pushing a
// chain low down bends the chain there and cannot lever it open from the root. The settle passes
// after it make the bone lengths two-way and repeat them with the colliders until they agree: a
// pushed particle drags its parent out through the bone between them, pass after pass, until the
// whole chain clears the limb. A length only has to stay within the chain's ratio limits, so the
// cloth stretches as far as its data lets it.

const WORKGROUP = 256u;
// Stiffnesses and drags are given per 1/90 s step and converted to the substep length
const REFERENCE_RATE = 90.0;
const REFERENCE_STEP = 1.0 / REFERENCE_RATE;
// Passes per substep that settle the bones' lengths, the links and the colliders together
const SETTLE_ITERATIONS = 12u;
// How far a link stretches beyond the animated spacing before it holds: a garment's pleats open
// as a limb spreads it
const LINK_STRETCH = 1.3;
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

// The share of its error a constraint corrects in a step of length h (unit inverse mass), given
// the share it corrects in a reference step: XPBD with the compliance h0² (1 / share - 1)
fn constraint_share(reference_share: f32, h: f32) -> f32 {
  if reference_share >= 1.0 {
    return 1.0;
  }
  if reference_share <= 0.0 {
    return 0.0;
  }
  let ratio = REFERENCE_STEP / h;
  return 1.0 / (1.0 + (1.0 / reference_share - 1.0) * ratio * ratio);
}

// The restore spring's angular frequency (unit mass), from its reference-step share
fn restore_frequency(reference_share: f32) -> f32 {
  let s = clamp(reference_share, 0.0, 0.999999);
  return sqrt(s / (1.0 - s)) / REFERENCE_STEP;
}

// The correction particle `child` owes the bone from `parent` to it: half of how far the bone
// is outside the chain's length limits around its animated length, none of it when the parent is
// an anchor's and the anchor cannot take its half
fn settle_bone(child_pos: vec3f, parent: u32, child: u32, cloth: Cloth) -> vec3f {
  let d = child_pos - state[parent].pos.xyz;
  let len = length(d);
  let rest_length = length(anim_pos(child) - anim_pos(parent));
  if len < 1e-7 || rest_length < 1e-7 {
    return vec3f(0.0);
  }
  let target_length = clamp(len, rest_length * cloth.clamp_min, rest_length * cloth.clamp_max);
  let share = select(0.5, 1.0, particles[parent].parent < 0);
  return d / len * ((target_length - len) * share);
}

// The rotation of a chain's animated shape about its root that best fits where its particles
// are: the rotational part of `fit` (sum of current x animated offsets), by Müller et al.'s
// iteration from the identity
fn fit_rotation(fit: mat3x3f) -> vec4f {
  var q = vec4f(0.0, 0.0, 0.0, 1.0);
  for (var k = 0u; k < 16u; k++) {
    let r = quat_to_mat3(q);
    let omega = (cross(r[0], fit[0]) + cross(r[1], fit[1]) + cross(r[2], fit[2])) /
      (abs(dot(r[0], fit[0]) + dot(r[1], fit[1]) + dot(r[2], fit[2])) + 1e-9);
    let w = length(omega);
    if w < 1e-7 {
      break;
    }
    let axis = omega / w;
    q = normalize(quat_mul(vec4f(axis * sin(w * 0.5), cos(w * 0.5)), q));
  }
  return q;
}

// A spring's reference-step share spread over the settle passes of a substep of length h
fn settle_share(reference_share: f32, h: f32) -> f32 {
  return 1.0 - pow(1.0 - constraint_share(reference_share, h), 1.0 / f32(SETTLE_ITERATIONS));
}

// The share of its deviation a particle restores toward its animated pose in a reference step:
// its own, raised toward 1 as its weight falls. A clip that lowers the weight wants the
// garment to keep to its animation; it still collides, which blending the animation over the
// simulation's result would not
fn restore_of(i: u32, p: ClothParticle) -> f32 {
  return mix(1.0, p.restore, anim[i][0].w);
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
      var v = state[i].vel.xyz;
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
        let restore = constraint_share(restore_of(i, p), h);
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
          let stiffness = constraint_share(p.stiffness, h);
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

    for (var iteration = 0u; iteration < SETTLE_ITERATIONS; iteration++) {
      // Bone lengths, both ways: each particle gathers the corrections of the bones to its
      // parent and children (anchors do not move), averaged; `delta` holds the result until
      // every particle has read its neighbours
      for (var i = lid; i < n; i += WORKGROUP) {
        let p = particles[i];
        let pos = state[i].pos.xyz;
        if p.parent < 0 {
          state[i].delta = vec4f(pos, 0.0);
          continue;
        }
        let cloth = cloths[p.cloth];
        var correction = settle_bone(pos, u32(p.parent), i, cloth);
        var count = 1.0;
        for (var c = 0u; c < p.child_count; c++) {
          let child = indices[frame_step.children_offset + p.child_start + c];
          correction -= settle_bone(state[child].pos.xyz, i, child, cloth);
          count += 1.0;
        }
        state[i].delta = vec4f(pos + correction / count, 0.0);
      }
      storageBarrier();
      // The chain keeps its animated shape as it turns about its root, by the restore's share:
      // a bone pushed aside turns the bones above it with it instead of folding the joint
      let roots = level_start(1u);
      for (var r = lid; r < roots; r += WORKGROUP) {
        let origin = state[r].delta.xyz;
        let animated_origin = anim_pos(r);
        var fit = mat3x3f(vec3f(0.0), vec3f(0.0), vec3f(0.0));
        for (var j = roots; j < n; j++) {
          if particles[j].root != r {
            continue;
          }
          let a = anim_pos(j) - animated_origin;
          let x = state[j].delta.xyz - origin;
          fit += mat3x3f(x * a.x, x * a.y, x * a.z);
        }
        let turn = quat_to_mat3(fit_rotation(fit));
        state[r].pos = vec4f(origin, 0.0);
        for (var j = roots; j < n; j++) {
          let p = particles[j];
          if p.root != r {
            continue;
          }
          let x = state[j].delta.xyz;
          let goal = origin + turn * (anim_pos(j) - animated_origin);
          state[j].pos = vec4f(x + (goal - x) * settle_share(restore_of(j, p), h), 0.0);
        }
      }
      storageBarrier();
      for (var i = lid; i < n; i += WORKGROUP) {
        state[i].delta = state[i].pos;
      }
      storageBarrier();
      // Then out of the colliders, the particle and the bone to its parent
      for (var i = lid; i < n; i += WORKGROUP) {
        let p = particles[i];
        var pos = state[i].delta.xyz;
        if p.parent >= 0 {
          let cloth = cloths[p.cloth];
          let parent = u32(p.parent);
          let pp = state[parent].delta.xyz;
          var contact = state[i].contact.x;
          for (var c = 0u; c < cloth.collider_count; c++) {
            let collider = collider_at(indices[frame_step.colliders_offset + cloth.collider_start + c], along);
            let slack = (p.slack_start + c) * 2u;
            let push = collide(pos, p.radius - collider_slack[slack], collider);
            pos += push;
            let bone_slack = collider_slack[slack + 1u];
            let swing = collide_edge(pp, particles[parent].radius - bone_slack, pos, p.radius - bone_slack, collider);
            if dot(swing, swing) > 0.0 {
              pos = pp + normalize(pos + swing - pp) * length(pos - pp);
            }
            contact = max(contact, select(0.0, cloth.friction, dot(push, push) + dot(swing, swing) > 0.0));
          }
          state[i].contact = vec4f(contact);
        }
        state[i].pos = vec4f(pos, 0.0);
      }
      storageBarrier();

      // Across the garment: a link keeps its two particles no farther apart than the animation
      // has them, give or take the stretch of the pleats, and lets them draw together (a skirt
      // folds, it does not stretch round the legs).
      // The correction is shared between the particles that are free to move; a group's links
      // touch disjoint particles, so a group moves at once
      for (var g = 0u; g < frame_step.link_group_count; g++) {
        let first = indices[frame_step.link_groups_offset + g];
        let count = indices[frame_step.link_groups_offset + g + 1u] - first;
        for (var k = lid; k < count; k += WORKGROUP) {
          let l = frame_step.links_offset + (first + k) * 2u;
          let a = indices[l];
          let b = indices[l + 1u];
          let pa = particles[a];
          let pb = particles[b];
          let wa = select(1.0, 0.0, pa.parent < 0);
          let wb = select(1.0, 0.0, pb.parent < 0);
          let d = state[b].pos.xyz - state[a].pos.xyz;
          let len = length(d);
          let rest = length(anim_pos(b) - anim_pos(a)) * LINK_STRETCH;
          if wa + wb > 0.0 && len > rest && len > 1e-7 {
            let share = constraint_share(min(pa.stiffness, pb.stiffness), h);
            let correction = d / len * ((len - rest) * share / (wa + wb));
            state[a].pos = vec4f(state[a].pos.xyz + correction * wa, 0.0);
            state[b].pos = vec4f(state[b].pos.xyz - correction * wb, 0.0);
          }
        }
        storageBarrier();
      }
    }

    for (var i = lid; i < n; i += WORKGROUP) {
      let p = particles[i];
      if p.parent < 0 {
        state[i].vel = vec4f(0.0);
        continue;
      }
      var v = (state[i].pos.xyz - state[i].prev_pos.xyz) / h;
      // The restore spring's damping acts on the deviation from the animated motion only
      let animated_velocity = (anim_pos(i) - state[i].prev_anim.xyz) / max(frame_step.dt, 1e-6);
      let decay = exp(-2.0 * frame_step.swing_damping * restore_frequency(restore_of(i, p)) * h);
      v = animated_velocity + (v - animated_velocity) * decay;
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
    let share = cloths[p.cloth].blend_weight;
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
