// Unit quaternions as vec4f(x, y, z, w)

fn quat_rotate(q: vec4f, v: vec3f) -> vec3f {
  let t = 2.0 * cross(q.xyz, v);
  return v + q.w * t + cross(q.xyz, t);
}

fn quat_mul(a: vec4f, b: vec4f) -> vec4f {
  return vec4f(a.w * b.xyz + b.w * a.xyz + cross(a.xyz, b.xyz), a.w * b.w - dot(a.xyz, b.xyz));
}

// The rotation by `share` of q's angle about its axis (q with w >= 0)
fn quat_scale(q: vec4f, share: f32) -> vec4f {
  let s = length(q.xyz);
  if s < 1e-7 {
    return vec4f(0.0, 0.0, 0.0, 1.0);
  }
  let half_angle = atan2(s, q.w) * share;
  return vec4f(q.xyz / s * sin(half_angle), cos(half_angle));
}

// The shortest rotation taking unit vector a onto unit vector b
fn quat_between(a: vec3f, b: vec3f) -> vec4f {
  let d = dot(a, b);
  if d < -0.999999 {
    var axis = cross(vec3f(1.0, 0.0, 0.0), a);
    if dot(axis, axis) < 1e-6 {
      axis = cross(vec3f(0.0, 1.0, 0.0), a);
    }
    return vec4f(normalize(axis), 0.0);
  }
  return normalize(vec4f(cross(a, b), 1.0 + d));
}

fn quat_to_mat3(q: vec4f) -> mat3x3f {
  let x = q.x; let y = q.y; let z = q.z; let w = q.w;
  return mat3x3f(
    vec3f(1.0 - 2.0 * (y * y + z * z), 2.0 * (x * y + z * w), 2.0 * (x * z - y * w)),
    vec3f(2.0 * (x * y - z * w), 1.0 - 2.0 * (x * x + z * z), 2.0 * (y * z + x * w)),
    vec3f(2.0 * (x * z + y * w), 2.0 * (y * z - x * w), 1.0 - 2.0 * (x * x + y * y)),
  );
}
