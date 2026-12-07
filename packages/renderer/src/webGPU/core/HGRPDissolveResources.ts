import { BindGroupManager } from './BindGroupManager';
import { HGRP_OUTLINE_BIND_GROUP_ENTRIES } from './HGRPMaterialResources';
import { persistent } from './resourceGraph';

// GPU layouts of the character dissolve (material/hgrp subsystems.ts `characterDissolve`) in the
// passes that draw a material without its own group 2: the outline hull, the depth prepass and
// the character shadow caster. Each reads the material's uniform buffer and the dissolve noise
// under the names the material's group 2 gives them (hgrp_material, dissolve_tex,
// base_sampler), so lighting/hgrp/character_dissolve.wgsl is the one definition of the clip.

// The outline layout plus the dissolve noise at binding 4 (passes/hgrp_outline_dissolve_bindings.wgsl).
export const HGRP_OUTLINE_DISSOLVE_BIND_GROUP_LAYOUT_ID = 'hgrpOutlineDissolveBindGroupLayout';

export function getOrCreateHGRPOutlineDissolveBindGroupLayout(
  bindGroupManager: BindGroupManager,
): GPUBindGroupLayout {
  return (
    bindGroupManager.getBindGroupLayout(HGRP_OUTLINE_DISSOLVE_BIND_GROUP_LAYOUT_ID) ??
    bindGroupManager.createBindGroupLayout(persistent(HGRP_OUTLINE_DISSOLVE_BIND_GROUP_LAYOUT_ID), {
      entries: [
        ...HGRP_OUTLINE_BIND_GROUP_ENTRIES,
        { binding: 4, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: 'float' } },
      ],
      label: HGRP_OUTLINE_DISSOLVE_BIND_GROUP_LAYOUT_ID,
    })
  );
}

// Group 3 of the depth prepass's and the shadow caster's dissolve pipelines
// (passes/hgrp_dissolve_clip.wgsl): the material uniform, the noise and its sampler.
export const HGRP_DISSOLVE_CLIP_GROUP = 3;
export const HGRP_DISSOLVE_CLIP_BIND_GROUP_LAYOUT_ID = 'hgrpDissolveClipBindGroupLayout';

export function getOrCreateHGRPDissolveClipBindGroupLayout(
  bindGroupManager: BindGroupManager,
): GPUBindGroupLayout {
  return (
    bindGroupManager.getBindGroupLayout(HGRP_DISSOLVE_CLIP_BIND_GROUP_LAYOUT_ID) ??
    bindGroupManager.createBindGroupLayout(persistent(HGRP_DISSOLVE_CLIP_BIND_GROUP_LAYOUT_ID), {
      entries: [
        { binding: 0, visibility: GPUShaderStage.FRAGMENT, buffer: { type: 'uniform' } },
        { binding: 1, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: 'float' } },
        { binding: 2, visibility: GPUShaderStage.FRAGMENT, sampler: { type: 'filtering' } },
      ],
      label: HGRP_DISSOLVE_CLIP_BIND_GROUP_LAYOUT_ID,
    })
  );
}

// A pipeline layout's group indices are dense, so a pass whose dissolve pipeline uses group 3
// without groups 1..2 of its own fills them with an empty layout and an empty bind group.
const EMPTY_BIND_GROUP_LAYOUT_ID = 'emptyBindGroupLayout';

export function getOrCreateEmptyBindGroupLayout(
  bindGroupManager: BindGroupManager,
): GPUBindGroupLayout {
  return (
    bindGroupManager.getBindGroupLayout(EMPTY_BIND_GROUP_LAYOUT_ID) ??
    bindGroupManager.createBindGroupLayout(persistent(EMPTY_BIND_GROUP_LAYOUT_ID), {
      entries: [],
      label: EMPTY_BIND_GROUP_LAYOUT_ID,
    })
  );
}

export function getOrCreateEmptyBindGroup(bindGroupManager: BindGroupManager): GPUBindGroup {
  return bindGroupManager.createBindGroup(persistent('emptyBindGroup'), {
    layout: getOrCreateEmptyBindGroupLayout(bindGroupManager),
    entries: [],
    label: 'emptyBindGroup',
  });
}
