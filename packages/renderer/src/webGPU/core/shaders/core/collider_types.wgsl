// A sphere, capsule or plane collider (renderer/compute/cloth/clothLayout packs it)

const SHAPE_SPHERE = 0u;
const SHAPE_CAPSULE = 1u;
const SHAPE_PLANE = 2u;

struct Collider {
  // Sphere centre / capsule start / plane point, and the radius there
  a: vec4f,
  // Capsule end and its radius / plane normal
  b: vec4f,
  shape: u32,
  _pad0: u32,
  _pad1: u32,
  _pad2: u32,
}
