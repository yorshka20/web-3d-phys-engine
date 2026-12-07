// Needs core/palette_patch_types.wgsl. Layout: ClothStage's patch layout.

@group(0) @binding(0) var<uniform> patch_step: PalettePatchStep;
@group(0) @binding(1) var<storage, read> simulated_world: array<mat4x4f>;
@group(0) @binding(2) var<storage, read> patches: array<PalettePatch>;
@group(0) @binding(3) var<storage, read_write> palette: array<mat4x4f>;
