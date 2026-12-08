// The HGRP (HypergryphRenderPipeline) material family: descriptor vocabulary plus the
// contract that turns it into GPU state. Declared once here, derived everywhere else:
//
//   descriptor.ts   descriptor / preset shapes, shader variants, preset -> descriptor factory
//   subsystems.ts   feature table (tier, master switch, texture slots, WGSL hook)
//   permutation.ts  variant + enabled static subsystems <-> canonical shader id
//   textures.ts     texture slot registry, per-variant slot order, group-2 binding numbers
//   primitives.ts   param / field / struct types and constructors
//   params.ts       the uniform field tables (with composite pack rules)
//   layout.ts       byte layouts of the uniform structs + the packer
//   wgsl.ts         generated shader fragments (struct declarations, group-2 bindings, off-stubs)
//   particle.ts     the particle path: vertex streams -> TEXCOORD mapping, particle shader ids
//   override.ts     an entity VFX's runtime material override applied to a descriptor
//   gui.ts          calibration GUI schema
//   debugView.ts    the names of the debug view's slot, channel and term indices
//   shadingState.ts a model's calibration state: snapshot, apply, compare, optional layers
//   validate.ts     cross-table self-check, run below at module load
//
// GPU-object factories (bind group layouts) live in webGPU/core/HGRPMaterialResources.ts; the
// shader modules and the pass stages in webGPU/hgrp/ (the material family).

export * from './debugView';
export * from './descriptor';
export * from './gui';
export * from './layout';
export * from './override';
export * from './params';
export * from './particle';
export * from './permutation';
export * from './primitives';
export * from './shadingState';
export * from './subsystems';
export * from './textures';
export * from './validate';
export * from './wgsl';

import { validateHGRPContract } from './validate';

validateHGRPContract();
