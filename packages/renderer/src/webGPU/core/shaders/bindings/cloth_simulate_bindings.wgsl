// Needs core/cloth_types.wgsl, core/collider_types.wgsl. Layout: ClothStage's simulate layout.

@group(0) @binding(0) var<uniform> frame_step: ClothStep;
@group(0) @binding(1) var<storage, read> particles: array<ClothParticle>;
// levels (level_count + 1 offsets), then the children lists, then each chain's collider list,
// then the links (two particles each) and the link groups' offsets (link_group_count + 1)
@group(0) @binding(2) var<storage, read> indices: array<u32>;
@group(0) @binding(3) var<storage, read> cloths: array<Cloth>;
// Per particle, its animated world matrix; column 0's w, unused by an affine matrix, holds how
// freely it moves this frame (ClothJob.weights)
@group(0) @binding(4) var<storage, read> anim: array<mat4x4f>;
@group(0) @binding(5) var<storage, read> colliders: array<Collider>;
@group(0) @binding(6) var<storage, read_write> state: array<ClothState>;
@group(0) @binding(7) var<storage, read_write> out_world: array<mat4x4f>;
// Per particle and collider of its chain, its own and its bone's rest-pose overlap
// (ClothRig.colliderSlack)
@group(0) @binding(8) var<storage, read> collider_slack: array<f32>;
