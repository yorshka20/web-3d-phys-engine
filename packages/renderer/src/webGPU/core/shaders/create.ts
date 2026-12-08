import {
  HGRP_MATERIAL_PARAMS_LAYOUT,
  hgrpDebugViewFragment,
  hgrpGroup2BindingsFragment,
  hgrpOffStubFragment,
  hgrpParamsLayoutForVariant,
  HGRPParticleStream,
  hgrpParticleShaderForId,
  hgrpParticleStreamsFragment,
  hgrpPermutation,
  hgrpPermutationForShaderId,
  HGRPPermutation,
  HGRPPermutationShaderId,
  hgrpPermutationSuffix,
  HGRPShaderVariant,
  hgrpSplitShaderId,
  hgrpSubsystem,
  hgrpSubsystemIncludes,
  HGRPSubsystemId,
  hgrpVariantForShaderId,
  isHGRPShaderId,
} from '../../../material/hgrp';
import { shaderFragmentRegistry } from './registry';
import {
  CheckerboardShaderModule,
  CoordinateShaderModule,
  EmissiveShaderModule,
  FIRE_MATERIAL_DEFAULT_PARAMS,
  FireMaterialShaderModule,
  FlowInstancedShaderModule,
  IconInstancedShaderModule,
  GLTFInstancedShaderModule,
  GLTFMaterialShaderModule,
  HGRPMaterialShaderModule,
  PARTICLE_UNLIT_DEFAULT_PARAMS,
  ParticleUnlitShaderModule,
  PMX_MATERIAL_DEFAULT_PARAMS,
  PMXMaterialShaderModule,
  PulsewaveShaderModule,
  WATER_MATERIAL_DEFAULT_PARAMS,
  WaterMaterialShaderModule,
} from './types/material';
import { ShaderModule } from './types/shader';

/**
 * Create PMX Material Shader Module
 */
export function createPMXMaterialShaderModule(): PMXMaterialShaderModule {
  return {
    id: 'pmx_material_shader',
    name: 'PMX Material Shader',
    description: 'PMX model material shader with multi-texture support and PMX-specific features',
    type: 'render',
    fileName: 'materials/PMXMaterial.wgsl',
    sourceCode: shaderFragmentRegistry.get('materials/PMXMaterial.wgsl') || '',
    includes: [
      'core/constants.wgsl',
      'core/uniforms.wgsl',
      'core/vertex_types.wgsl',
      'bindings/pmx_bindings.wgsl',
      'math/geometry.wgsl',
      'lighting/phong.wgsl',
    ],
    compilationOptions: {
      vertexFormat: ['pmx', 'full'],
      defines: {
        ENABLE_TOON_SHADING: false,
        ENABLE_NORMAL_MAPPING: true,
        // No environment-map bind group exists yet (PipelineManager only reserves one)
        ENABLE_ENVIRONMENT_MAPPING: false,
      },
      optimization: 'performance',
      debug: false,
    },
    runtimeParams: PMX_MATERIAL_DEFAULT_PARAMS,
    renderState: {
      blendMode: 'alpha-blend',
      depthTest: true,
      depthWrite: true,
      cullMode: 'back',
      frontFace: 'cw',
      sampleCount: 1,
    },
    version: '1.0.0',
    author: 'WebGPU 3D Physics Engine',
    tags: ['pmx', 'material', 'multi-texture', 'toon-shading'],
  };
}

/**
 * Create Water Material Shader Module
 */
export function createWaterMaterialShaderModule(): WaterMaterialShaderModule {
  return {
    id: 'water_material_shader',
    name: 'Water Material Shader',
    description: 'Animated water with wave effects and fresnel reflection',
    type: 'render',
    fileName: 'materials/WaterMaterial.wgsl',
    sourceCode: shaderFragmentRegistry.get('materials/WaterMaterial.wgsl') || '',
    includes: [
      'core/constants.wgsl',
      'core/uniforms.wgsl',
      'core/vertex_types.wgsl',
      'bindings/water_bindings.wgsl',
      'math/noise.wgsl',
      'lighting/phong.wgsl',
    ],
    compilationOptions: {
      vertexFormat: ['full'],
      defines: {
        ENABLE_WAVE_ANIMATION: true,
        ENABLE_FRESNEL: true,
      },
      optimization: 'performance',
      debug: false,
    },
    runtimeParams: WATER_MATERIAL_DEFAULT_PARAMS,
    renderState: {
      blendMode: 'alpha-blend',
      depthTest: true,
      depthWrite: false,
      cullMode: 'none',
      frontFace: 'ccw',
      sampleCount: 1,
    },
    version: '1.0.0',
    author: 'WebGPU 3D Physics Engine',
    tags: ['water', 'animation', 'fresnel', 'transparent'],
  };
}

/**
 * Create Fire Material Shader Module
 */
export function createFireMaterialShaderModule(): FireMaterialShaderModule {
  return {
    id: 'fire_material_shader',
    name: 'Fire Material Shader',
    description: 'Flickering fire with distortion and color gradients',
    type: 'render',
    fileName: 'materials/FireMaterial.wgsl',
    sourceCode: shaderFragmentRegistry.get('materials/FireMaterial.wgsl') || '',
    includes: [
      'core/constants.wgsl',
      'core/uniforms.wgsl',
      'core/vertex_types.wgsl',
      'bindings/fire_bindings.wgsl',
      'math/color.wgsl',
      'math/noise.wgsl',
    ],
    compilationOptions: {
      vertexFormat: ['full'],
      defines: {
        ENABLE_FLICKER: true,
        ENABLE_DISTORTION: true,
      },
      optimization: 'performance',
      debug: false,
    },
    runtimeParams: FIRE_MATERIAL_DEFAULT_PARAMS,
    renderState: {
      blendMode: 'alpha-blend',
      depthTest: true,
      depthWrite: false,
      cullMode: 'none',
      frontFace: 'ccw',
      sampleCount: 1,
    },
    version: '1.0.0',
    author: 'WebGPU 3D Physics Engine',
    tags: ['fire', 'animation', 'distortion', 'transparent'],
  };
}

export function createCheckerboardShaderModule(): CheckerboardShaderModule {
  return {
    id: 'checkerboard_shader',
    name: 'Checkerboard Shader',
    description: 'Checkerboard pattern shader',
    type: 'render',
    fileName: 'materials/Checkerboard.wgsl',
    sourceCode: shaderFragmentRegistry.get('materials/Checkerboard.wgsl') || '',
    includes: [
      'core/constants.wgsl',
      'core/uniforms.wgsl',
      'core/vertex_types.wgsl',
      'bindings/simple_bindings.wgsl',
    ],
    compilationOptions: {
      vertexFormat: ['full'],
      defines: {
        ENABLE_CHECKERBOARD: true,
        ALPHA_MODE_OPAQUE: true,
      },
    },
    runtimeParams: {
      cellSize: {
        type: 'f32' as const,
        defaultValue: 1.0,
        description: 'Checker cell size, in world units',
        min: 0.05,
        max: 50.0,
        step: 0.05,
      },
      offset: {
        type: 'vec2' as const,
        defaultValue: [0.0, 0.0],
        description: 'World xz where a cell corner lies, in world units',
      },
      colorA: {
        type: 'vec3' as const,
        defaultValue: [1.0, 1.0, 1.0],
        description: 'Color of one cell parity, linear',
      },
      colorB: {
        type: 'vec3' as const,
        defaultValue: [0.5, 0.5, 0.5],
        description: 'Color of the other cell parity, linear; equal to colorA for a plain floor',
      },
      fadeColor: {
        type: 'vec3' as const,
        defaultValue: [0.0, 0.0, 0.0],
        description: 'What the floor fades into toward its rim (the backdrop color), linear',
      },
      fadeStart: {
        type: 'f32' as const,
        defaultValue: 1.0e6,
        description: 'Distance from the origin where the fade begins, in world units',
        min: 0.0,
        max: 400.0,
        step: 1.0,
      },
      fadeEnd: {
        type: 'f32' as const,
        defaultValue: 2.0e6,
        description: 'Distance from the origin where the floor is fully the fade color',
        min: 0.0,
        max: 400.0,
        step: 1.0,
      },
    },
    renderState: {
      blendMode: 'replace',
      depthTest: true,
      depthWrite: true,
      cullMode: 'back',
    },
    version: '1.0.0',
    author: 'WebGPU 3D Physics Engine',
    tags: ['checkerboard', 'pattern', 'transparent'],
  };
}

/**
 * Create Coordinate Shader Module
 */
export function createCoordinateShaderModule(): CoordinateShaderModule {
  return {
    id: 'coordinate_shader',
    name: 'Coordinate Shader',
    description: 'Coordinate system visualization shader with color-coded axes',
    type: 'render',
    fileName: 'materials/Coordinate.wgsl',
    sourceCode: shaderFragmentRegistry.get('materials/Coordinate.wgsl') || '',
    includes: [
      'core/constants.wgsl',
      'core/uniforms.wgsl',
      'core/vertex_types.wgsl',
      'bindings/simple_bindings.wgsl',
    ],
    compilationOptions: {
      vertexFormat: ['colored'],
    },
    runtimeParams: {},
    renderState: {
      blendMode: 'replace',
      depthTest: true,
      depthWrite: true,
      cullMode: 'none',
      frontFace: 'ccw',
      sampleCount: 1,
    },
    version: '1.0.0',
    author: 'WebGPU 3D Physics Engine',
    tags: ['coordinate', 'axes', 'debug', 'visualization'],
  };
}

/**
 * Create Emissive Shader Module
 */
export function createEmissiveShaderModule(): EmissiveShaderModule {
  return {
    id: 'emissive_shader',
    name: 'Emissive Shader',
    description: 'Emissive material with animated color cycling and pulsing effects',
    type: 'render',
    fileName: 'materials/Emissive.wgsl',
    sourceCode: shaderFragmentRegistry.get('materials/Emissive.wgsl') || '',
    includes: [
      'core/constants.wgsl',
      'core/uniforms.wgsl',
      'core/vertex_types.wgsl',
      'bindings/simple_bindings.wgsl',
      'math/color.wgsl',
    ],
    compilationOptions: {
      vertexFormat: ['full'],
    },
    runtimeParams: {},
    renderState: {
      blendMode: 'replace',
      depthTest: true,
      depthWrite: true,
      cullMode: 'back',
      frontFace: 'ccw',
      sampleCount: 1,
    },
    version: '1.0.0',
    author: 'WebGPU 3D Physics Engine',
    tags: ['emissive', 'animation', 'pulsing', 'color-cycle'],
  };
}

/**
 * Create Pulsewave Shader Module
 */
export function createPulsewaveShaderModule(): PulsewaveShaderModule {
  return {
    id: 'pulsewave_shader',
    name: 'Pulsewave Shader',
    description: 'Animated pulsewave effect with HSV color cycling and wave distortion',
    type: 'render',
    fileName: 'materials/Pulsewave.wgsl',
    sourceCode: shaderFragmentRegistry.get('materials/Pulsewave.wgsl') || '',
    includes: [
      'core/constants.wgsl',
      'core/uniforms.wgsl',
      'core/vertex_types.wgsl',
      'bindings/simple_bindings.wgsl',
      'math/color.wgsl',
    ],
    compilationOptions: {
      vertexFormat: ['full'],
    },
    runtimeParams: {},
    renderState: {
      blendMode: 'replace',
      depthTest: true,
      depthWrite: true,
      cullMode: 'back',
      frontFace: 'ccw',
      sampleCount: 1,
    },
    version: '1.0.0',
    author: 'WebGPU 3D Physics Engine',
    tags: ['pulsewave', 'animation', 'hsv', 'wave-distortion'],
  };
}

export function createDefaultShaderModule(): ShaderModule {
  return {
    id: 'default_shader',
    name: 'Default Shader',
    description: 'Default shader for fallback',
    type: 'render',
    fileName: 'materials/Default.wgsl',
    sourceCode: shaderFragmentRegistry.get('materials/Default.wgsl') || '',
    includes: ['core/constants.wgsl'],
    compilationOptions: {
      vertexFormat: ['full'],
    },
    runtimeParams: {},
    renderState: {
      blendMode: 'replace',
      depthTest: true,
      depthWrite: true,
      cullMode: 'back',
      frontFace: 'ccw',
      sampleCount: 1,
    },
    version: '1.0.0',
    author: 'WebGPU 3D Physics Engine',
    tags: ['default', 'fallback'],
  };
}

// ---------------------------------------------------------------------------------------
// HGRP: modules derived from a permutation id
// ---------------------------------------------------------------------------------------
//
// An HGRP material's customShaderId names its permutation (material/hgrp/permutation.ts):
// `hgrp_skin_shader+ramp+shadowLut+normal`. The pass shaders that shade a material through
// its own group-2 bind group (eye overlay, brow-through, hair stencil) carry the same suffix.
// None of these modules is listed in the catalog — createDerivedShaderModule builds one when
// ShaderManager first meets its id, so exactly the permutations the scene uses get compiled.
// The includes select, per static subsystem, its hook fragment or its generated off-stub, and
// the generated group-2 fragment declares only the enabled subsystems' textures.

const HGRP_VARIANT_MAIN: Record<HGRPShaderVariant, { fileName: string; description: string }> = {
  CharacterNPR: {
    fileName: 'materials/HGRPNpr.wgsl',
    description: 'HGRP CharacterNPR material shader (cloth / general)',
  },
  CharacterNPR_Skin: {
    fileName: 'materials/HGRPSkin.wgsl',
    description: 'HGRP CharacterNPR_Skin material shader (face + body)',
  },
  CharacterNPR_Hair: {
    fileName: 'materials/HGRPHair.wgsl',
    description: 'HGRP CharacterNPR_Hair material shader',
  },
  CharacterNPR_Eye: {
    fileName: 'materials/HGRPEye.wgsl',
    description: 'HGRP CharacterNPR_Eye material shader (brow + iris)',
  },
  CharacterNPR_VFX: {
    fileName: 'materials/HGRPVfx.wgsl',
    description: 'HGRP CharacterNPR_VFX material shader (character effect layers)',
  },
  CharacterNPR_OverlayShadow: {
    fileName: 'materials/HGRPOverlayShadow.wgsl',
    description: 'HGRP CharacterNPR_OverlayShadow material shader (multiply shadow shells)',
  },
  VFXBaseV2: {
    fileName: 'materials/HGRPVfxBase.wgsl',
    description:
      'HGRP Effect/VFXBaseV2 material shader (general effect: trails, sheets, particles)',
  },
  VFXIce: {
    fileName: 'materials/HGRPVfxIce.wgsl',
    description: 'HGRP Effect/VFXIce material shader (unlit ice crystals)',
  },
  VFXRefract: {
    fileName: 'materials/HGRPVfxRefract.wgsl',
    description: 'HGRP Effect/VFXRefract material shader (screen refraction, distortion phase)',
  },
  VFXRadialBlur: {
    fileName: 'materials/HGRPVfxRadialBlur.wgsl',
    description: 'HGRP Effect/VFXRadialBlur material shader (zoom blur, distortion phase)',
  },
  VFXDitherAlpha: {
    fileName: 'materials/HGRPVfxDitherAlpha.wgsl',
    description: 'HGRP/Effect/VFXDitherAlpha (dithered alpha cut, Default Lit or emissive)',
  },
  VFXDitherAlphaNoLighting: {
    fileName: 'materials/HGRPVfxDitherAlphaNoLighting.wgsl',
    description: 'HGRP/Effect/VFXDitherAlphaNoLighting (dithered alpha cut, unlit color)',
  },
  LitEffect: {
    fileName: 'materials/HGRPLitEffect.wgsl',
    description: 'HGRP/LitEffect (metallic-roughness surface under Default Lit, emission)',
  },
  VFXAdvance: {
    fileName: 'materials/HGRPVfxAdvance.wgsl',
    description: 'HGRP Effect/VFXAdvance material shader (entity effect overlays on a mesh)',
  },
  VFXCaptureMesh: {
    fileName: 'materials/HGRPVfxAdvance.wgsl',
    description: 'HGRP Effect/VFXCaptureMesh (afterimage ghosts, on the VFXAdvance core)',
  },
  VFXWater: {
    fileName: 'materials/HGRPVfxWater.wgsl',
    description: 'HGRP/Effect/VFXWater (premultiplied transparent surface, its own forward light)',
  },
  VFXDecal: {
    fileName: 'materials/HGRPVfxDecal.wgsl',
    description: 'HGRP/Effect/VFXDecal (box projector over the scene depth)',
  },
  VFXCharacterOutline: {
    fileName: 'materials/HGRPVfxCharacterOutline.wgsl',
    description: 'HGRP/Effect/VFXCharacterOutline (tinted inverted hull of an entity VFX overlay)',
  },
  VFXCharacterGrowing: {
    fileName: 'materials/HGRPVfxCharacterGrowing.wgsl',
    description: 'HGRP/Effect/VFXCharacterGrowing (lit band at an entity VFX cut-off plane)',
  },
  Leaf: {
    fileName: 'materials/HGRPLeaf.wgsl',
    description: 'HGRP/Foliage/Leaf (alpha-tested leaves under the two-sided foliage model)',
  },
};

// Pass shaders built on a material permutation. `vertex`: include the shared vertex stage
// (the eye overlay brings its own depth-biased one). `shading`: include the NPR core and the
// subsystem hooks.
export const HGRP_PASS_SHADERS = {
  eyeOverlay: {
    id: 'hgrp_eye_overlay_shader',
    variant: 'CharacterNPR_Eye',
    fileName: 'passes/hgrp_eye_overlay.wgsl',
    name: 'HGRP Eye Overlay Shader',
    description: 'HGRP iris overlay (Eye shading with camera-biased depth)',
    vertex: false,
    shading: true,
    tags: ['hgrp', 'eye', 'npr'],
  },
  furPrepass: {
    id: 'hgrp_fur_prepass_shader',
    variant: 'CharacterNPR',
    fileName: 'passes/hgrp_fur_prepass.wgsl',
    name: 'HGRP Fur Prepass Shader',
    description: 'HGRP opaque fur strand coverage (dithered depth-only pre-draw)',
    vertex: true,
    shading: true,
    tags: ['hgrp', 'fur', 'prepass'],
  },
  hairUnderBrow: {
    id: 'hgrp_hair_under_brow_shader',
    variant: 'CharacterNPR_Hair',
    fileName: 'passes/hgrp_hair_under_brow.wgsl',
    name: 'HGRP Hair Under Brow Shader',
    description: 'HGRP hair strands inside the brow cut-out (hair shading, stencil yield)',
    vertex: true,
    shading: true,
    tags: ['hgrp', 'hair', 'brow', 'npr'],
  },
} as const satisfies Record<
  string,
  {
    id: string;
    variant: HGRPShaderVariant;
    fileName: string;
    name: string;
    description: string;
    vertex: boolean;
    shading: boolean;
    tags: readonly string[];
  }
>;

export type HGRPPassShader = keyof typeof HGRP_PASS_SHADERS;

// Shader id of a pass shader specialized for one material's permutation.
export function hgrpPassShaderId(pass: HGRPPassShader, permutation: HGRPPermutation): string {
  const spec = HGRP_PASS_SHADERS[pass];
  if (permutation.variant !== spec.variant) {
    throw new Error(
      `HGRP ${pass} pass shades ${spec.variant} materials, got ${permutation.variant}`,
    );
  }
  return spec.id + hgrpPermutationSuffix(permutation.enabled);
}

// The CharacterNPR family shares one shading core; the VFX variant shares only the vertex
// stage, bringing its own uniform block and bindings (no ramp, no rim, no _BaseMap).
function hgrpNprFamilyIncludes(
  permutation: HGRPPermutation,
  options: { vertex: boolean; shading: boolean },
): string[] {
  return [
    'core/constants.wgsl',
    'core/uniforms.wgsl',
    'core/hgrp_uv.wgsl',
    'core/gltf_types.wgsl',
    hgrpParamsLayoutForVariant(permutation.variant).fragmentPath,
    'core/gltf_morphing.wgsl',
    'core/gltf_skinning.wgsl',
    'core/hgrp_transform.wgsl',
    'math/color.wgsl',
    'bindings/hgrp_bindings.wgsl',
    'bindings/hgrp_frame_bindings.wgsl',
    hgrpGroup2BindingsFragment(permutation),
    ...(options.vertex ? ['core/hgrp_vertex.wgsl', 'core/hgrp_npr_vertex_main.wgsl'] : []),
    ...(options.shading
      ? [
          ...hgrpSubsystemIncludes(permutation),
          'lighting/hgrp_scene_light.wgsl',
          'lighting/hgrp_lighting.wgsl',
          'lighting/hgrp_weather.wgsl',
          'lighting/hgrp_shadow.wgsl',
          'lighting/hgrp_punctual.wgsl',
          'lighting/hgrp_npr.wgsl',
          ...(permutation.variant === 'CharacterNPR_Eye' ? ['lighting/hgrp_eye_shading.wgsl'] : []),
          ...(permutation.variant === 'CharacterNPR_Hair'
            ? ['lighting/hgrp_hair_shading.wgsl']
            : []),
          'core/hgrp_debug.wgsl',
          hgrpDebugViewFragment(permutation),
        ]
      : []),
  ];
}

// VFXBaseV2 shares the effect helpers and, on a mesh, the HGRP vertex stage, under its own
// entry; its keywords are subsystem hooks like the character shaders'. On a particle system
// the vertex entry expands the particle instead and builds TEXCOORD0/1 from the renderer's
// vertex streams (material/hgrp/particle.ts); the fragment stage is the same.
//
// The vertex entries of the effect variants: on a mesh renderer and on a particle system. The
// distortion shaders share one pair, each material file defining the hgrp_effect_vertex they
// call; VFXDecal's pair builds its box from the model matrix or the particle, each defining
// where the decal's custom-data scrolls come from (hgrp_vfxdecal_custom). `shared` is a variant's
// own core fragment, included ahead of either entry: its varyings and the helpers both build
// them with (core/hgrp_vfxdecal.wgsl). The lit
// shaders that push their vertices (VFXWater, VFXDitherAlpha) share one pair, each
// defining hgrp_lit_effect_vertex_offset; VFXIce and the entity VFX overlay shaders
// (VFXCharacterOutline / Growing) have no particle path. `lit` marks the shaders lit by the GGX (Trowbridge-Reitz) models: the
// GBuffer ones shade through the Default Lit model (lighting/hgrp_default_lit.wgsl), VFXWater
// and Leaf (the two-sided foliage model) through their own over the same lobe; all share one
// varyings struct
// (core/hgrp_lit_effect.wgsl). `'varyings'` takes that struct without the lighting: an unlit
// shader on the lit-effect vertex entries (VFXDitherAlphaNoLighting).
const HGRP_EFFECT_VERTEX_ENTRIES: Partial<
  Record<
    HGRPShaderVariant,
    { mesh: string; particle?: string; shared?: string; lit?: true | 'varyings' }
  >
> = {
  CharacterNPR_VFX: {
    mesh: 'core/hgrp_vfx_mesh_vertex.wgsl',
    particle: 'core/hgrp_vfx_particle_vertex.wgsl',
  },
  VFXBaseV2: {
    mesh: 'core/hgrp_vfxbase_mesh_vertex.wgsl',
    particle: 'core/hgrp_vfxbase_particle_vertex.wgsl',
  },
  VFXIce: { mesh: 'core/hgrp_vfxice_mesh_vertex.wgsl' },
  VFXRefract: {
    mesh: 'core/hgrp_effect_mesh_vertex.wgsl',
    particle: 'core/hgrp_effect_particle_vertex.wgsl',
  },
  VFXRadialBlur: {
    mesh: 'core/hgrp_effect_mesh_vertex.wgsl',
    particle: 'core/hgrp_effect_particle_vertex.wgsl',
  },
  VFXDitherAlpha: {
    mesh: 'core/hgrp_offset_lit_effect_mesh_vertex.wgsl',
    particle: 'core/hgrp_offset_lit_effect_particle_vertex.wgsl',
    lit: true,
  },
  VFXDitherAlphaNoLighting: {
    mesh: 'core/hgrp_offset_lit_effect_mesh_vertex.wgsl',
    particle: 'core/hgrp_offset_lit_effect_particle_vertex.wgsl',
    lit: 'varyings',
  },
  LitEffect: {
    mesh: 'core/hgrp_lit_effect_mesh_vertex.wgsl',
    particle: 'core/hgrp_lit_effect_particle_vertex.wgsl',
    lit: true,
  },
  VFXWater: {
    mesh: 'core/hgrp_offset_lit_effect_mesh_vertex.wgsl',
    particle: 'core/hgrp_offset_lit_effect_particle_vertex.wgsl',
    lit: true,
  },
  VFXCharacterOutline: { mesh: 'core/hgrp_vfxcharacteroutline_mesh_vertex.wgsl' },
  VFXCharacterGrowing: { mesh: 'core/hgrp_vfxcharactergrowing_mesh_vertex.wgsl' },
  VFXDecal: {
    mesh: 'core/hgrp_vfxdecal_mesh_vertex.wgsl',
    particle: 'core/hgrp_vfxdecal_particle_vertex.wgsl',
    shared: 'core/hgrp_vfxdecal.wgsl',
  },
  Leaf: { mesh: 'core/hgrp_lit_effect_mesh_vertex.wgsl', lit: true },
};

function hgrpVfxBaseIncludes(
  permutation: HGRPPermutation,
  particleStreams?: readonly HGRPParticleStream[],
): string[] {
  const entries = HGRP_EFFECT_VERTEX_ENTRIES[permutation.variant];
  if (!entries || (particleStreams && !entries.particle)) {
    throw new Error(`HGRP ${permutation.variant}: no effect vertex entry for this renderer`);
  }
  const lit =
    entries.lit === true
      ? [
          'core/hgrp_lit_effect.wgsl',
          'lighting/hgrp_scene_light.wgsl',
          'lighting/hgrp_default_lit.wgsl',
        ]
      : entries.lit === 'varyings'
        ? ['core/hgrp_lit_effect.wgsl']
        : [];
  const vertex = particleStreams
    ? [...PARTICLE_VERTEX_INCLUDES, hgrpParticleStreamsFragment(particleStreams), entries.particle!]
    : [
        'core/gltf_skinning.wgsl',
        'core/hgrp_transform.wgsl',
        'core/hgrp_vertex.wgsl',
        entries.mesh,
      ];
  return [
    'core/constants.wgsl',
    'core/uniforms.wgsl',
    'core/hgrp_uv.wgsl',
    'core/gltf_types.wgsl',
    hgrpParamsLayoutForVariant(permutation.variant).fragmentPath,
    // Declares the morph-target storage type hgrp_bindings binds in group 1
    'core/gltf_morphing.wgsl',
    'bindings/hgrp_bindings.wgsl',
    'bindings/hgrp_frame_bindings.wgsl',
    hgrpGroup2BindingsFragment(permutation),
    ...lit,
    ...(entries.shared ? [entries.shared] : []),
    ...vertex,
    'core/hgrp_vfx_common.wgsl',
    ...hgrpSubsystemIncludes(permutation),
    'core/hgrp_debug.wgsl',
    hgrpDebugViewFragment(permutation),
  ];
}

// VFXAdvance draws on a mesh only (the host character's, for an entity effect overlay): the
// HGRP vertex stage under its own entry, the effect helpers and its keyword hooks.
function hgrpVfxAdvanceIncludes(permutation: HGRPPermutation): string[] {
  return [
    'core/constants.wgsl',
    'core/uniforms.wgsl',
    'core/hgrp_uv.wgsl',
    'core/gltf_types.wgsl',
    hgrpParamsLayoutForVariant(permutation.variant).fragmentPath,
    'core/gltf_morphing.wgsl',
    'core/gltf_skinning.wgsl',
    'bindings/hgrp_bindings.wgsl',
    'bindings/hgrp_frame_bindings.wgsl',
    hgrpGroup2BindingsFragment(permutation),
    'core/hgrp_vertex.wgsl',
    'core/hgrp_vfx_common.wgsl',
    ...hgrpSubsystemIncludes(permutation),
    'core/hgrp_debug.wgsl',
    hgrpDebugViewFragment(permutation),
  ];
}

// The overlay-shadow shells are unlit multiply layers: the shared vertex stage, their own
// uniform block and one mask — no lighting core, no hooks.
function hgrpOverlayShadowIncludes(permutation: HGRPPermutation): string[] {
  return [
    'core/constants.wgsl',
    'core/uniforms.wgsl',
    'core/hgrp_uv.wgsl',
    'core/gltf_types.wgsl',
    hgrpParamsLayoutForVariant(permutation.variant).fragmentPath,
    'core/gltf_morphing.wgsl',
    'core/gltf_skinning.wgsl',
    'bindings/hgrp_bindings.wgsl',
    'bindings/hgrp_frame_bindings.wgsl',
    hgrpGroup2BindingsFragment(permutation),
    'core/hgrp_vertex.wgsl',
    'core/hgrp_vertex_main.wgsl',
    'core/hgrp_debug.wgsl',
    hgrpDebugViewFragment(permutation),
  ];
}

function hgrpMaterialIncludes(permutation: HGRPPermutation): string[] {
  switch (permutation.variant) {
    case 'CharacterNPR_OverlayShadow':
      return hgrpOverlayShadowIncludes(permutation);
    case 'VFXBaseV2':
    case 'VFXIce':
    case 'VFXRefract':
    case 'VFXRadialBlur':
    case 'CharacterNPR_VFX':
    case 'VFXDitherAlpha':
    case 'VFXDitherAlphaNoLighting':
    case 'LitEffect':
    case 'VFXWater':
    case 'VFXCharacterOutline':
    case 'VFXCharacterGrowing':
    case 'VFXDecal':
    case 'Leaf':
      return hgrpVfxBaseIncludes(permutation);
    case 'VFXAdvance':
    case 'VFXCaptureMesh':
      return hgrpVfxAdvanceIncludes(permutation);
    default:
      return hgrpNprFamilyIncludes(permutation, { vertex: true, shading: true });
  }
}

const HGRP_RENDER_STATE = {
  blendMode: 'replace',
  depthTest: true,
  depthWrite: true,
  cullMode: 'back',
  frontFace: 'ccw',
  sampleCount: 1,
} as const;

function createHGRPMaterialShaderModule(shaderId: string): HGRPMaterialShaderModule {
  const permutation = hgrpPermutationForShaderId(shaderId);
  const main = HGRP_VARIANT_MAIN[permutation.variant];
  return {
    id: shaderId as HGRPPermutationShaderId,
    name: `HGRP ${permutation.variant} Shader`,
    description: main.description,
    type: 'render',
    fileName: main.fileName,
    sourceCode: shaderFragmentRegistry.get(main.fileName) || '',
    includes: hgrpMaterialIncludes(permutation),
    compilationOptions: { vertexFormat: ['full'] },
    runtimeParams: {},
    renderState: HGRP_RENDER_STATE,
    version: '1.0.0',
    author: 'WebGPU 3D Physics Engine',
    tags: ['hgrp', 'npr', 'character', permutation.variant, ...permutation.enabled],
  };
}

function createHGRPParticleShaderModule(
  id: string,
  permutation: HGRPPermutation,
  streams: readonly HGRPParticleStream[],
): ShaderModule {
  const main = HGRP_VARIANT_MAIN[permutation.variant];
  return {
    id,
    name: `HGRP ${permutation.variant} Particle Shader`,
    description: `${main.description}, particle vertex stage`,
    type: 'render',
    fileName: main.fileName,
    sourceCode: shaderFragmentRegistry.get(main.fileName) || '',
    includes: hgrpVfxBaseIncludes(permutation, streams),
    compilationOptions: { vertexFormat: ['full'] },
    runtimeParams: {},
    // The particle stage owns its pipelines and render state; this block is descriptive only.
    renderState: HGRP_RENDER_STATE,
    version: '1.0.0',
    author: 'WebGPU 3D Physics Engine',
    tags: ['hgrp', 'particle', permutation.variant, ...permutation.enabled],
  };
}

function createHGRPPassShaderModule(
  pass: HGRPPassShader,
  enabled: readonly HGRPSubsystemId[],
): ShaderModule {
  const spec = HGRP_PASS_SHADERS[pass];
  const permutation = hgrpPermutation(spec.variant, enabled);
  return {
    id: hgrpPassShaderId(pass, permutation),
    name: spec.name,
    description: spec.description,
    type: 'render',
    fileName: spec.fileName,
    sourceCode: shaderFragmentRegistry.get(spec.fileName) || '',
    includes: hgrpNprFamilyIncludes(permutation, { vertex: spec.vertex, shading: spec.shading }),
    compilationOptions: { vertexFormat: ['full'] },
    runtimeParams: {},
    // The pass stages own their pipelines and render state; this block is descriptive only.
    renderState: HGRP_RENDER_STATE,
    version: '1.0.0',
    author: 'WebGPU 3D Physics Engine',
    tags: [...spec.tags, ...enabled],
  };
}

// The outline shader is shared by every HGRP variant and permutation (its pipeline is
// pass-private — front-face culling is not expressible in the semantic pipeline key — and its
// private group 2 reads the shared uniform block). The character dissolve is the one subsystem
// that shapes it: a dissolving material's hull is drawn by a second module that binds the
// dissolve noise and carries the hook, the other by one that carries its off-stub.
export const HGRP_OUTLINE_SHADER_ID = 'hgrp_outline_shader';
export const HGRP_OUTLINE_DISSOLVE_SHADER_ID = 'hgrp_outline_dissolve_shader';

export function createHGRPOutlineShaderModule(dissolve = false): ShaderModule {
  const characterDissolve = hgrpSubsystem('characterDissolve');
  return {
    id: dissolve ? HGRP_OUTLINE_DISSOLVE_SHADER_ID : HGRP_OUTLINE_SHADER_ID,
    name: 'HGRP Outline Shader',
    description: 'HGRP inverted-hull outline (world-constant width, lit base color)',
    type: 'render',
    fileName: 'passes/hgrp_outline.wgsl',
    sourceCode: shaderFragmentRegistry.get('passes/hgrp_outline.wgsl') || '',
    includes: [
      'core/uniforms.wgsl',
      'core/hgrp_uv.wgsl',
      'core/gltf_types.wgsl',
      HGRP_MATERIAL_PARAMS_LAYOUT.fragmentPath,
      'core/gltf_morphing.wgsl',
      'core/gltf_skinning.wgsl',
      'core/hgrp_transform.wgsl',
      'math/color.wgsl',
      'lighting/hgrp_scene_light.wgsl',
      'lighting/hgrp_lighting.wgsl',
      ...(dissolve
        ? ['passes/hgrp_outline_dissolve_bindings.wgsl', characterDissolve.wgsl!.include]
        : [hgrpOffStubFragment(characterDissolve.id)]),
    ],
    compilationOptions: {
      vertexFormat: ['full'],
    },
    runtimeParams: {},
    renderState: {
      blendMode: 'replace',
      depthTest: true,
      depthWrite: true,
      cullMode: 'front',
      frontFace: 'ccw',
      sampleCount: 1,
    },
    version: '1.0.0',
    author: 'WebGPU 3D Physics Engine',
    tags: ['hgrp', 'outline', 'npr', ...(dissolve ? ['characterDissolve'] : [])],
  };
}

// A module for an id the catalog does not list, or undefined if no family derives it. HGRP ids
// carry their permutation; a malformed HGRP id throws (a typo must not become a silent miss).
export function createDerivedShaderModule(id: string): ShaderModule | undefined {
  if (!isHGRPShaderId(id)) {
    return undefined;
  }
  const particle = hgrpParticleShaderForId(id);
  if (particle) {
    return createHGRPParticleShaderModule(id, particle.permutation, particle.streams);
  }
  const { base, enabled } = hgrpSplitShaderId(id);
  if (hgrpVariantForShaderId(base)) {
    return createHGRPMaterialShaderModule(id);
  }
  const pass = (Object.keys(HGRP_PASS_SHADERS) as HGRPPassShader[]).find(
    (key) => HGRP_PASS_SHADERS[key].id === base,
  );
  return pass ? createHGRPPassShaderModule(pass, enabled) : undefined;
}

// The vertex input and expansion every particle shader shares (core/particle_expand.wgsl):
// the per-batch group-1 block is declared by particle_bindings, the camera `mvp` by the
// shader's own group-0/1 bindings fragment.
export const PARTICLE_VERTEX_INCLUDES = [
  'core/particle_instance.wgsl',
  'bindings/particle_bindings.wgsl',
  'core/particle_expand.wgsl',
] as const;

export function createParticleUnlitShaderModule(): ParticleUnlitShaderModule {
  return {
    id: 'particle_unlit_shader',
    name: 'Particle Unlit Shader',
    description: 'Unlit particle: texture-sheet texture x instance color, premultiplied output',
    type: 'render',
    fileName: 'materials/ParticleUnlit.wgsl',
    sourceCode: shaderFragmentRegistry.get('materials/ParticleUnlit.wgsl') || '',
    includes: [
      'core/constants.wgsl',
      'core/uniforms.wgsl',
      'bindings/simple_bindings.wgsl',
      ...PARTICLE_VERTEX_INCLUDES,
    ],
    compilationOptions: {
      vertexFormat: ['full'],
    },
    runtimeParams: PARTICLE_UNLIT_DEFAULT_PARAMS,
    // The particle stage owns the pipeline (depth read-only, blend from the material); this
    // block is descriptive only.
    renderState: {
      blendMode: 'alpha-blend',
      depthTest: true,
      depthWrite: false,
      cullMode: 'none',
      frontFace: 'ccw',
      sampleCount: 1,
    },
    version: '1.0.0',
    author: 'WebGPU 3D Physics Engine',
    tags: ['particle', 'unlit', 'transparent'],
  };
}

export function createGLTFMaterialShaderModule(): GLTFMaterialShaderModule {
  return {
    id: 'gltf_material_shader',
    name: 'GLTF Material Shader',
    description: 'GLTF model material shader with multi-texture support and GLTF-specific features',
    type: 'render',
    fileName: 'materials/Gltf.wgsl',
    sourceCode: shaderFragmentRegistry.get('materials/Gltf.wgsl') || '',
    includes: [
      'core/constants.wgsl',
      'core/uniforms.wgsl',
      'core/gltf_types.wgsl',
      'bindings/gltf_bindings.wgsl',
      'lighting/gltf_shading.wgsl',
    ],
    compilationOptions: {
      vertexFormat: ['full'],
    },
    runtimeParams: {},
    renderState: {
      blendMode: 'replace',
      depthTest: true,
      depthWrite: true,
      cullMode: 'back',
      frontFace: 'ccw',
      sampleCount: 1,
    },
    version: '1.0.0',
    author: 'WebGPU 3D Physics Engine',
    tags: ['gltf', 'material', 'multi-texture'],
  };
}

export const GLTF_INSTANCED_SHADER_ID = 'gltf_instanced_shader';

export function createGLTFInstancedShaderModule(): GLTFInstancedShaderModule {
  return {
    id: GLTF_INSTANCED_SHADER_ID,
    name: 'GLTF Instanced Shader',
    description:
      'GLTF material per instance of an instance batch, with an optional atlas, shaded by the scene lighting',
    type: 'render',
    fileName: 'materials/GltfInstanced.wgsl',
    sourceCode: shaderFragmentRegistry.get('materials/GltfInstanced.wgsl') || '',
    includes: [
      'core/constants.wgsl',
      'math/quaternion.wgsl',
      'core/uniforms.wgsl',
      'core/gltf_types.wgsl',
      'bindings/gltf_bindings.wgsl',
      'bindings/hgrp_frame_bindings.wgsl',
      'lighting/hgrp_scene_light.wgsl',
      'lighting/hgrp_default_lit.wgsl',
      'core/hgrp_uv.wgsl',
      'core/hgrp_vfx_common.wgsl',
    ],
    compilationOptions: {
      vertexFormat: ['gltf'],
    },
    runtimeParams: {},
    // The instance stage owns the pipeline; this block is descriptive only.
    renderState: {
      blendMode: 'replace',
      depthTest: true,
      depthWrite: true,
      cullMode: 'back',
      frontFace: 'ccw',
      sampleCount: 1,
    },
    version: '1.0.0',
    author: 'WebGPU 3D Physics Engine',
    tags: ['gltf', 'material', 'instanced'],
  };
}

export const FLOW_INSTANCED_SHADER_ID = 'flow_instanced_shader';

export function createFlowInstancedShaderModule(): FlowInstancedShaderModule {
  return {
    id: FLOW_INSTANCED_SHADER_ID,
    name: 'Flow Instanced Shader',
    description: 'Unlit alpha-blended surface with layers travelling along V, per instance',
    type: 'render',
    fileName: 'materials/FlowInstanced.wgsl',
    sourceCode: shaderFragmentRegistry.get('materials/FlowInstanced.wgsl') || '',
    includes: ['core/constants.wgsl', 'core/uniforms.wgsl', 'core/gltf_types.wgsl'],
    compilationOptions: {
      vertexFormat: ['gltf'],
    },
    runtimeParams: {},
    // The instance stage owns the pipeline; this block is descriptive only.
    renderState: {
      blendMode: 'alpha-blend',
      depthTest: true,
      depthWrite: false,
      cullMode: 'back',
      frontFace: 'ccw',
      sampleCount: 1,
    },
    version: '1.0.0',
    author: 'WebGPU 3D Physics Engine',
    tags: ['material', 'instanced', 'unlit', 'transparent'],
  };
}

export const ICON_INSTANCED_SHADER_ID = 'icon_instanced_shader';

export function createIconInstancedShaderModule(): IconInstancedShaderModule {
  return {
    id: ICON_INSTANCED_SHADER_ID,
    name: 'Icon Instanced Shader',
    description: 'An atlas icon on a rounded plate, facing the camera or lying flat, per instance',
    type: 'render',
    fileName: 'materials/IconInstanced.wgsl',
    sourceCode: shaderFragmentRegistry.get('materials/IconInstanced.wgsl') || '',
    includes: ['core/constants.wgsl', 'core/uniforms.wgsl', 'core/gltf_types.wgsl'],
    compilationOptions: {
      vertexFormat: ['gltf'],
    },
    runtimeParams: {},
    // The instance stage owns the pipeline; this block is descriptive only.
    renderState: {
      blendMode: 'alpha-blend',
      depthTest: true,
      depthWrite: false,
      cullMode: 'none',
      frontFace: 'ccw',
      sampleCount: 1,
    },
    version: '1.0.0',
    author: 'WebGPU 3D Physics Engine',
    tags: ['material', 'instanced', 'unlit', 'transparent'],
  };
}

// Every fixed shader module the renderer knows about. Registering is this list; compilation
// happens on first use (ShaderManager.ensureCompiled), so a module nothing draws is never
// compiled. Adding a shader = one .wgsl file under shaders/ (auto-registered by the fragment
// registry glob) + one factory entry here. HGRP material and pass shaders are not listed: they
// are derived per permutation (createDerivedShaderModule).
function createComputeShaderModule(
  id: string,
  fileName: string,
  includes: string[],
  description: string,
): ShaderModule {
  return {
    id,
    name: id,
    description,
    type: 'compute',
    fileName,
    sourceCode: shaderFragmentRegistry.get(fileName) || '',
    includes,
    compilationOptions: { vertexFormat: [] },
  };
}

export const CLOTH_SIMULATE_SHADER = 'cloth_simulate';
export const PALETTE_PATCH_SHADER = 'palette_patch';

export function createClothSimulateShaderModule(): ShaderModule {
  return createComputeShaderModule(
    CLOTH_SIMULATE_SHADER,
    'compute/cloth_simulate.wgsl',
    [
      'core/cloth_types.wgsl',
      'core/collider_types.wgsl',
      'bindings/cloth_simulate_bindings.wgsl',
      'math/quaternion.wgsl',
      'math/collision.wgsl',
      'math/noise.wgsl',
    ],
    "Bone cloth: steps one character's chains per workgroup",
  );
}

export function createPalettePatchShaderModule(): ShaderModule {
  return createComputeShaderModule(
    PALETTE_PATCH_SHADER,
    'compute/palette_patch.wgsl',
    ['core/palette_patch_types.wgsl', 'bindings/palette_patch_bindings.wgsl'],
    "Writes simulated joints into a skin's joint palette",
  );
}

export const FACTORY_TICK_SHADER = 'factory_tick';

export function createFactoryTickShaderModule(): ShaderModule {
  return createComputeShaderModule(
    FACTORY_TICK_SHADER,
    'compute/factory_tick.wgsl',
    ['generated/factory_params.wgsl'],
    'Factory simulation: one fixed step per three dispatches, then the belt items as instances',
  );
}

export function createShaderModules(): ShaderModule[] {
  return [
    createDefaultShaderModule(),
    createCheckerboardShaderModule(),
    createCoordinateShaderModule(),
    createEmissiveShaderModule(),
    createPulsewaveShaderModule(),
    createPMXMaterialShaderModule(),
    createWaterMaterialShaderModule(),
    createFireMaterialShaderModule(),
    createGLTFMaterialShaderModule(),
    createGLTFInstancedShaderModule(),
    createFlowInstancedShaderModule(),
    createIconInstancedShaderModule(),
    createHGRPOutlineShaderModule(),
    createParticleUnlitShaderModule(),
    createHGRPOutlineShaderModule(true),
    createClothSimulateShaderModule(),
    createPalettePatchShaderModule(),
    createFactoryTickShaderModule(),
  ];
}
