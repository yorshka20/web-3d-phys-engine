import type { UnitySamplerState } from '@renderer/webGPU/core/TextureManager';

// The cooked character set (hgrp-cook `scripts/wuwa/`, contract version 2): the kb's
// design/wuwa-assets/cooked-contract.md. The material records take hgrp's preset shape (shader,
// textures, samplers, floats, colors, keywords), so values are read by the same names the
// calibration tooling uses. Every path is relative to the set's root, two levels above a
// model's URL.

export const WUWA_PRESET_VERSION = 2;

/** A glb section: a mesh node drawn with each of its passes in turn, in UE's order. */
export interface WuwaSection {
  index: number;
  // The glb mesh node, `<section>_<slot>`
  node: string;
  // Material slots: the section's own first (the glb material's name), then its extra slots
  passes: string[];
  castShadow: boolean;
  morphTargets?: number;
}

/**
 * What a pass is (slot prefix first, else the base material): the main pass (MI_), the outline
 * hull (OL_), a stencil write (HET), the hair drawn again over the stencil (HETA_), the bangs'
 * shadow on the face (FS_).
 */
export type WuwaPassKind = 'main' | 'outline' | 'stencil' | 'hairThrough' | 'faceShadow';

/** A slot's texture sampler state, as hgrp's (Unity enums) and its color space. */
export interface WuwaPresetSampler extends UnitySamplerState {
  colorSpace?: 'sRGB' | 'linear';
}

/** The material's own render state, as UE's material carries it. */
export interface WuwaMaterialState {
  shadingModel: string;
  blendMode: string;
  twoSided: boolean;
  alphaCutoff: number;
}

/** One material slot, its values resolved over its base material's defaults by the cook. */
export interface WuwaPresetMaterial {
  // The base material (`M_Char_Com`, `M_CharacterOutline`, ...)
  shader: string;
  kind: WuwaPassKind;
  state: WuwaMaterialState;
  renderQueue?: number;
  // UE texture parameter -> file
  textures: Readonly<Record<string, string>>;
  samplers?: Readonly<Record<string, WuwaPresetSampler>>;
  floats: Readonly<Record<string, number>>;
  // RGBA
  colors: Readonly<Record<string, readonly number[]>>;
  // The static switches set on; `keywordsOff` those set off. A switch in neither keeps the
  // family's default (from the shader dump): the cook does not carry the bases' defaults.
  keywords?: readonly string[];
  keywordsOff?: readonly string[];
}

/** `<id>/preset.json`. */
export interface WuwaPreset {
  schemaVersion: number;
  character: string;
  // The rig's head joint by node name: the frame the face and eye shade in
  headJoint?: string;
  sections: WuwaSection[];
  materials: Readonly<Record<string, WuwaPresetMaterial>>;
}
