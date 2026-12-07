// Needs core/collider_types.wgsl

// Push a sphere of radius r at p out of collider c; returns the push (zero when clear)
fn collide(p: vec3f, r: f32, c: Collider) -> vec3f {
  if c.shape == SHAPE_PLANE {
    let depth = dot(p - c.a.xyz, c.b.xyz) - r;
    return select(vec3f(0.0), -depth * c.b.xyz, depth < 0.0);
  }
  var t = 0.0;
  var closest = c.a.xyz;
  if c.shape == SHAPE_CAPSULE {
    let segment = c.b.xyz - c.a.xyz;
    let length_sq = dot(segment, segment);
    if length_sq > 1e-12 {
      t = clamp(dot(p - c.a.xyz, segment) / length_sq, 0.0, 1.0);
    }
    closest = c.a.xyz + segment * t;
  }
  let reach = mix(c.a.w, c.b.w, t) + r;
  let away = p - closest;
  let distance = length(away);
  if distance >= reach {
    return vec3f(0.0);
  }
  let normal = select(vec3f(0.0, 1.0, 0.0), away / distance, distance > 1e-7);
  return normal * (reach - distance);
}

// The parameters (s on p0-p1, t on q0-q1) of the closest points of two segments
fn closest_segment_params(p0: vec3f, p1: vec3f, q0: vec3f, q1: vec3f) -> vec2f {
  let d1 = p1 - p0;
  let d2 = q1 - q0;
  let r = p0 - q0;
  let a = dot(d1, d1);
  let e = dot(d2, d2);
  let f = dot(d2, r);
  if a <= 1e-12 && e <= 1e-12 {
    return vec2f(0.0);
  }
  if a <= 1e-12 {
    return vec2f(0.0, clamp(f / e, 0.0, 1.0));
  }
  let c = dot(d1, r);
  if e <= 1e-12 {
    return vec2f(clamp(-c / a, 0.0, 1.0), 0.0);
  }
  let b = dot(d1, d2);
  let denom = a * e - b * b;
  var s = select(0.0, clamp((b * f - c * e) / denom, 0.0, 1.0), denom > 1e-12);
  var t = (b * s + f) / e;
  if t < 0.0 {
    t = 0.0;
    s = clamp(-c / a, 0.0, 1.0);
  } else if t > 1.0 {
    t = 1.0;
    s = clamp((b - c) / a, 0.0, 1.0);
  }
  return vec2f(s, t);
}

// Keep the segment p0-p1 (radii r0 at p0, r1 at p1) out of sphere / capsule c by moving p1
// alone, as a bone turning about its fixed parent end; returns p1's move (zero when clear).
// The contact's push is divided by how far along the bone it lies, so the bone swings clear;
// contacts at the parent end are the parent particle's own collision.
fn collide_edge(p0: vec3f, r0: f32, p1: vec3f, r1: f32, c: Collider) -> vec3f {
  if c.shape == SHAPE_PLANE {
    return vec3f(0.0);
  }
  let q1 = select(c.a.xyz, c.b.xyz, c.shape == SHAPE_CAPSULE);
  let st = closest_segment_params(p0, p1, c.a.xyz, q1);
  let s = st.x;
  if s < 0.1 {
    return vec3f(0.0);
  }
  // From a parent end inside the collider no turn of the bone clears it: that contact is the
  // parent particle's own
  let parent_push = collide(p0, r0, c);
  if dot(parent_push, parent_push) > 0.0 {
    return vec3f(0.0);
  }
  let on_bone = mix(p0, p1, s);
  let on_collider = mix(c.a.xyz, q1, st.y);
  let reach = mix(c.a.w, select(c.a.w, c.b.w, c.shape == SHAPE_CAPSULE), st.y) + mix(r0, r1, s);
  let away = on_bone - on_collider;
  let distance = length(away);
  if distance >= reach || distance < 1e-7 {
    return vec3f(0.0);
  }
  return away / distance * (reach - distance) / s;
}
