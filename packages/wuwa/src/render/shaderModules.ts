import type { ShaderModule } from '@renderer/webGPU/core/shaders/types/shader';
import { WUWA_SHADER_VARIANTS, type WuwaShaderVariant, wuwaShaderId } from './material/descriptor';
import {
  WUWA_MATERIAL_BINDINGS_FRAGMENT,
  WUWA_OUTLINE_BINDINGS_FRAGMENT,
  WUWA_PARAMS_FRAGMENT,
  wuwaShaderFile,
  wuwaVariantFragment,
} from './shaders/fragments';

// The family's shader modules: one per main-pass variant and the outline hull's. Every module is
// fixed (the catalog lists them); none is compiled until a pipeline first asks for it.

export const WUWA_OUTLINE_SHADER_ID = 'wuwa_outline_shader';

const VARIANT_MAIN: Record<WuwaShaderVariant, { fileName: string; description: string }> = {
  common: {
    fileName: 'materials/WuwaCommon.wgsl',
    description: 'Wuwa MSM_ToonCommon (cloth, body)',
  },
  hair: { fileName: 'materials/WuwaCommon.wgsl', description: 'Wuwa MSM_ToonHair' },
  face: { fileName: 'materials/WuwaFace.wgsl', description: 'Wuwa MSM_ToonFace (SDF face shadow)' },
  eye: { fileName: 'materials/WuwaEye.wgsl', description: 'Wuwa M_Char_Eye' },
};

// What every module is made of: the renderer's structs, skinning and morphing, the family's
// generated params, and the renderer's shading frame (group 3)
const SHARED_INCLUDES = [
  'core/constants.wgsl',
  'core/uniforms.wgsl',
  'core/gltf_types.wgsl',
  'core/gltf_morphing.wgsl',
  'core/gltf_skinning.wgsl',
  'math/color.wgsl',
  WUWA_PARAMS_FRAGMENT,
  'bindings/shading_frame_bindings.wgsl',
  'lighting/scene_light.wgsl',
];

const RENDER_STATE = {
  blendMode: 'replace',
  depthTest: true,
  depthWrite: true,
  cullMode: 'back',
  frontFace: 'ccw',
  sampleCount: 1,
} as const;

function variantModule(variant: WuwaShaderVariant): ShaderModule {
  const main = VARIANT_MAIN[variant];
  return {
    id: wuwaShaderId(variant),
    name: `Wuwa ${variant} shader`,
    description: main.description,
    type: 'render',
    fileName: main.fileName,
    sourceCode: wuwaShaderFile(main.fileName) ?? '',
    includes: [
      ...SHARED_INCLUDES,
      WUWA_MATERIAL_BINDINGS_FRAGMENT,
      wuwaVariantFragment(variant),
      'lighting/character_shadow.wgsl',
      'lighting/wuwa_toon.wgsl',
      'core/wuwa_vertex.wgsl',
    ],
    compilationOptions: { vertexFormat: ['full'] },
    runtimeParams: {},
    renderState: RENDER_STATE,
    tags: ['wuwa', 'toon', 'character', variant],
  };
}

function outlineModule(): ShaderModule {
  return {
    id: WUWA_OUTLINE_SHADER_ID,
    name: 'Wuwa outline shader',
    description: 'Wuwa M_CharacterOutline inverted hull',
    type: 'render',
    fileName: 'passes/wuwa_outline.wgsl',
    sourceCode: wuwaShaderFile('passes/wuwa_outline.wgsl') ?? '',
    includes: [...SHARED_INCLUDES, WUWA_OUTLINE_BINDINGS_FRAGMENT],
    compilationOptions: { vertexFormat: ['full'] },
    runtimeParams: {},
    renderState: { ...RENDER_STATE, cullMode: 'front' },
    tags: ['wuwa', 'outline'],
  };
}

export function wuwaShaderModules(): ShaderModule[] {
  return [...WUWA_SHADER_VARIANTS.map(variantModule), outlineModule()];
}

export function isWuwaShaderId(id: string): boolean {
  return id === WUWA_OUTLINE_SHADER_ID || WUWA_SHADER_VARIANTS.some((v) => wuwaShaderId(v) === id);
}
