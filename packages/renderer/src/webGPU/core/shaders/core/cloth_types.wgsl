// The bone cloth's buffer layouts (renderer/compute/cloth/clothLayout packs them)

struct ClothStep {
  // The model-space change that maps where a world-fixed point was last frame to where it is now
  inertia_rotation: vec4f,
  inertia_translation: vec3f,
  dt: f32,
  // World -> model rotation, for the chains' world-space gravity
  world_to_model: vec4f,
  particle_count: u32,
  level_count: u32,
  substeps: u32,
  reset: u32,
  _pad3: f32,
  children_offset: u32,
  colliders_offset: u32,
  // colliders holds this frame's, then last frame's
  collider_count: u32,
  // The scene wind's world velocity (m/s), and in w the simulation time its gusts run on
  wind: vec4f,
  // Damping ratio of the restore spring, on the deviation from the animated motion
  swing_damping: f32,
  // Where indices holds the links (particle pairs) and their groups' offsets, and how many
  // groups there are
  links_offset: u32,
  link_groups_offset: u32,
  link_group_count: u32,
}

struct ClothParticle {
  parent: i32,
  cloth: u32,
  child_start: u32,
  child_count: u32,
  radius: f32,
  gravity: f32,
  drag: f32,
  restore: f32,
  clamp_angle: f32,
  world_move: f32,
  world_rotation: f32,
  stiffness: f32,
  // Where colliders_slack holds this particle's rest overlap with each collider of its chain
  slack_start: u32,
  // The anchored root of its chain
  root: u32,
  _pad1: u32,
  _pad2: u32,
}

struct Cloth {
  gravity_dir: vec3f,
  max_velocity: f32,
  max_move_speed: f32,
  max_rotation_speed: f32,
  clamp_min: f32,
  clamp_max: f32,
  friction: f32,
  blend_weight: f32,
  collider_start: u32,
  collider_count: u32,
  average_rotation: u32,
  // The share of the wind's speed the chain's air moves at, how far gusts vary it, and how much
  // its particles gust together
  wind_influence: f32,
  wind_random_scale: f32,
  wind_synchronization: f32,
}

struct ClothState {
  pos: vec4f,
  vel: vec4f,
  prev_pos: vec4f,
  prev_anim: vec4f,
  // xyz: the friction share still owed by this substep's contacts
  contact: vec4f,
  // The particle's turn from its animated direction
  delta: vec4f,
}
