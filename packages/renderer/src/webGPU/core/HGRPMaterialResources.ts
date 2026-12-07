import {
  HGRP_SAMPLER_BINDINGS,
  HGRP_STENCIL_CHARACTER_BIT,
  HGRP_STENCIL_EYE_BIT,
  HGRP_STENCIL_GATE_MASK,
  HGRPPermutation,
  hgrpPermutationShaderId,
  HGRPStencilRole,
  hgrpTextureBindings,
} from '../../material/hgrp';
import { BindGroupManager } from './BindGroupManager';
import { persistent } from './resourceGraph';

/**
 * Bind group layouts for the HGRP material family. The group-2 entries derive from the
 * contract's slot tables (material/hgrp) — the same source MaterialBinder builds the
 * bind group entries from and the generated WGSL declares them from, so the three cannot
 * drift. Group 3 (per-frame globals) and the outline pass's private group 2 are declared here.
 */

// Group 3 for every HGRP variant pipeline: per-frame global resources — the prepass depth
// texture read by the screen-space rim, the SceneLighting uniform (key light + the character shader's engine globals) and
// the material debug view selector. One bind group per frame (owned by WebGPURenderer),
// shared across all HGRP draws.
export const HGRP_FRAME_BIND_GROUP_LAYOUT_ID = 'hgrpFrameBindGroupLayout';

export function getOrCreateHGRPFrameBindGroupLayout(
  bindGroupManager: BindGroupManager,
): GPUBindGroupLayout {
  const existing = bindGroupManager.getBindGroupLayout(HGRP_FRAME_BIND_GROUP_LAYOUT_ID);
  if (existing) {
    return existing;
  }

  return bindGroupManager.createBindGroupLayout(persistent(HGRP_FRAME_BIND_GROUP_LAYOUT_ID), {
    entries: [
      {
        binding: 0,
        // Vertex-visible as well: the outline's vertex stage reads the framebuffer size off
        // this texture for the stroke width's half-pixel floor.
        visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT,
        texture: { sampleType: 'depth' },
      },
      {
        binding: 1,
        // Vertex-visible as well: the effect shaders' vertex stages measure their metre lengths
        // (the pull toward the camera, world-axis offsets) by the world's units per metre.
        visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT,
        buffer: { type: 'uniform' },
      },
      {
        binding: 2,
        visibility: GPUShaderStage.FRAGMENT,
        buffer: { type: 'uniform' },
      },
      {
        // The character light rig (renderer/sceneLights.ts): a stage's per-character Character
        // Info lights, walked by the shading's additional-light loop. A storage buffer because
        // the rig runs to a few hundred lights across the roster.
        binding: 3,
        visibility: GPUShaderStage.FRAGMENT,
        buffer: { type: 'read-only-storage' },
      },
      {
        // The character self-shadow map and the non-filtering sampler its depths are gathered with
        binding: 4,
        visibility: GPUShaderStage.FRAGMENT,
        texture: { sampleType: 'depth' },
      },
      {
        binding: 5,
        visibility: GPUShaderStage.FRAGMENT,
        sampler: { type: 'non-filtering' },
      },
      {
        // The baked environment (renderer/passes/EnvironmentBakePass.ts): the IBL cubemap, its
        // trilinear sampler and the probe's spherical harmonics
        binding: 6,
        visibility: GPUShaderStage.FRAGMENT,
        texture: { sampleType: 'float', viewDimension: 'cube' },
      },
      {
        binding: 7,
        visibility: GPUShaderStage.FRAGMENT,
        sampler: { type: 'filtering' },
      },
      {
        binding: 8,
        visibility: GPUShaderStage.FRAGMENT,
        buffer: { type: 'read-only-storage' },
      },
      {
        // The scene color copy the distortion shaders sample (the authored shaders'
        // _SceneColorTexture, renderer/passes/ForwardPass.ts) and its linear clamp sampler
        binding: 9,
        visibility: GPUShaderStage.FRAGMENT,
        texture: { sampleType: 'float' },
      },
      {
        binding: 10,
        visibility: GPUShaderStage.FRAGMENT,
        sampler: { type: 'filtering' },
      },
      {
        // The character rain textures (renderer/sceneWeather.ts) as one array — four separate
        // textures would cost the heaviest permutations their headroom under the default 16
        // sampled textures per stage — and their linear repeat sampler
        binding: 11,
        visibility: GPUShaderStage.FRAGMENT,
        texture: { sampleType: 'float', viewDimension: '2d-array' },
      },
      {
        binding: 12,
        visibility: GPUShaderStage.FRAGMENT,
        sampler: { type: 'filtering' },
      },
      {
        // The character snow texture: its own size, so not a layer of the rain array; read
        // through the same sampler
        binding: 13,
        visibility: GPUShaderStage.FRAGMENT,
        texture: { sampleType: 'float' },
      },
    ],
    label: HGRP_FRAME_BIND_GROUP_LAYOUT_ID,
  });
}

// Group 2 for the HGRP outline stage: the material uniform (same buffer as the variant bind
// group; outline_width/offset_z are read in the vertex stage) plus the base map for the
// outline color, the _OutlineMask width mask (sampled in the VERTEX stage via
// textureSampleLevel, hence the sampler/mask visibilities). One layout for every variant; the matching
// declarations are hand-written in passes/hgrp_outline.wgsl.
export const HGRP_OUTLINE_BIND_GROUP_LAYOUT_ID = 'hgrpOutlineBindGroupLayout';

export const HGRP_OUTLINE_BIND_GROUP_ENTRIES: readonly GPUBindGroupLayoutEntry[] = [
  {
    binding: 0,
    visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT,
    buffer: { type: 'uniform' },
  },
  {
    binding: 1,
    visibility: GPUShaderStage.FRAGMENT,
    texture: { sampleType: 'float' },
  },
  {
    binding: 2,
    visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT,
    sampler: { type: 'filtering' },
  },
  {
    binding: 3,
    visibility: GPUShaderStage.VERTEX,
    texture: { sampleType: 'float' },
  },
];

export function getOrCreateHGRPOutlineBindGroupLayout(
  bindGroupManager: BindGroupManager,
): GPUBindGroupLayout {
  const existing = bindGroupManager.getBindGroupLayout(HGRP_OUTLINE_BIND_GROUP_LAYOUT_ID);
  if (existing) {
    return existing;
  }

  return bindGroupManager.createBindGroupLayout(persistent(HGRP_OUTLINE_BIND_GROUP_LAYOUT_ID), {
    entries: [...HGRP_OUTLINE_BIND_GROUP_ENTRIES],
    label: HGRP_OUTLINE_BIND_GROUP_LAYOUT_ID,
  });
}

// Group 2 of the character shadow pass's cutout pipeline: the cutout uniform (tiling, threshold,
// UV set, mip bias), the one texture whose alpha cuts (material/hgrp hgrpShadowCutout) and its
// sampler. Declared by hand in passes/character_shadow.wgsl.
export const HGRP_SHADOW_CUTOUT_BIND_GROUP_LAYOUT_ID = 'hgrpShadowCutoutBindGroupLayout';

export function getOrCreateHGRPShadowCutoutBindGroupLayout(
  bindGroupManager: BindGroupManager,
): GPUBindGroupLayout {
  return (
    bindGroupManager.getBindGroupLayout(HGRP_SHADOW_CUTOUT_BIND_GROUP_LAYOUT_ID) ??
    bindGroupManager.createBindGroupLayout(persistent(HGRP_SHADOW_CUTOUT_BIND_GROUP_LAYOUT_ID), {
      entries: [
        { binding: 0, visibility: GPUShaderStage.FRAGMENT, buffer: { type: 'uniform' } },
        { binding: 1, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: 'float' } },
        { binding: 2, visibility: GPUShaderStage.FRAGMENT, sampler: { type: 'filtering' } },
      ],
      label: HGRP_SHADOW_CUTOUT_BIND_GROUP_LAYOUT_ID,
    })
  );
}

// The stencil half of a depth-stencil state for one HGRP stencil role (material/hgrp
// hgrpStencilRole; the authored PreGBuffer / OverlayShadow stencil blocks, hgrp-shading-model §5).
// The reference value is pass state the encoder sets per material (hgrpStencilRef).
export function hgrpStencilState(role: HGRPStencilRole): Partial<GPUDepthStencilState> {
  switch (role) {
    case 'stamp': {
      const face: GPUStencilFaceState = { compare: 'always', passOp: 'replace' };
      return { stencilFront: face, stencilBack: face };
    }
    case 'hairYield': {
      // Passes only where the eye bit is clear: ref & 16 = 0 >= stencil & 16. The write mask
      // leaves the eye bit alone.
      const face: GPUStencilFaceState = { compare: 'greater-equal', passOp: 'replace' };
      return {
        stencilFront: face,
        stencilBack: face,
        stencilReadMask: HGRP_STENCIL_EYE_BIT,
        stencilWriteMask: 0xff & ~HGRP_STENCIL_EYE_BIT,
      };
    }
    case 'gate': {
      const face: GPUStencilFaceState = { compare: 'equal' };
      return { stencilFront: face, stencilBack: face, stencilReadMask: HGRP_STENCIL_GATE_MASK };
    }
    case 'decal': {
      const face: GPUStencilFaceState = { compare: 'equal' };
      return {
        stencilFront: face,
        stencilBack: face,
        stencilReadMask: HGRP_STENCIL_CHARACTER_BIT,
        stencilWriteMask: 0,
      };
    }
    default:
      return {};
  }
}

// Group 2 of one HGRP permutation: the uniform block, the enabled subsystems' texture slots
// (binding numbers are the variant table's, see material/hgrp/textures.ts), an effect variant's
// per-slot samplers and the two shared samplers. Cached by the permutation's shader id.
export function getOrCreateHGRPMaterialBindGroupLayout(
  bindGroupManager: BindGroupManager,
  permutation: HGRPPermutation,
): GPUBindGroupLayout {
  const layoutId = `hgrp_material_layout:${hgrpPermutationShaderId(permutation)}`;

  const existing = bindGroupManager.getBindGroupLayout(layoutId);
  if (existing) {
    return existing;
  }

  // The vertex stage reads the group too: the base-map tiling from the uniform and, for the
  // fur, the direction map's length channel through the clamp sampler.
  const stages = GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT;
  const entries: GPUBindGroupLayoutEntry[] = [
    // Material uniforms (HGRPMaterialParams / HGRPVfxParams)
    {
      binding: 0,
      visibility: stages,
      buffer: { type: 'uniform' },
    },
    ...hgrpTextureBindings(permutation).flatMap((tex): GPUBindGroupLayoutEntry[] => [
      {
        binding: tex.binding,
        visibility: stages,
        texture: { sampleType: 'float' },
      },
      ...(tex.sampler
        ? [
            {
              binding: tex.sampler.binding,
              visibility: stages,
              sampler: { type: 'filtering' as GPUSamplerBindingType },
            },
          ]
        : []),
    ]),
    {
      binding: HGRP_SAMPLER_BINDINGS.base,
      visibility: stages,
      sampler: { type: 'filtering' },
    },
    {
      binding: HGRP_SAMPLER_BINDINGS.ramp,
      visibility: stages,
      sampler: { type: 'filtering' },
    },
  ];

  return bindGroupManager.createBindGroupLayout(persistent(layoutId), {
    entries,
    label: layoutId,
  });
}
