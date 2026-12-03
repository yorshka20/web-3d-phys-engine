// The dissolve noise of a dissolving material's outline hull (webGPU/core/HGRPDissolveResources.ts
// getOrCreateHGRPOutlineDissolveBindGroupLayout), named as the material's own group 2 names it
// so lighting/hgrp/character_dissolve.wgsl reads it unchanged; sampled through base_sampler.
@group(2) @binding(4) var dissolve_tex: texture_2d<f32>; // _DissolveTex, default white
