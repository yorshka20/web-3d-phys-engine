// The cooked character set (hgrp-cook `scripts/wuwa/`, contract version 1): the kb's
// design/wuwa-assets/cooked-contract.md. Every path in these files is relative to the set's
// root, two levels above a model's URL.

export const WUWA_MATERIALS_VERSION = 1;

/** A glb section: a mesh node drawn with each of its passes in turn, in UE's order. */
export interface WuwaSection {
  index: number;
  // The glb mesh node, `<section>_<slot>`
  node: string;
  // Material slots: the section's own first, then its extra material slots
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

export type WuwaTextureAddress = 'repeat' | 'clamp' | 'mirror';

export interface WuwaTextureRef {
  // Relative to the set's root: `_textures/<UE path>.ktx2|.png|.hdr`
  file: string;
  srgb: boolean;
  address: [WuwaTextureAddress, WuwaTextureAddress];
  size: readonly [number | null, number | null];
  // Only when not a Texture2D (TextureCube, stored as an equirectangular .hdr)
  class?: string;
}

/**
 * One material slot: only what the instance chain sets, the rest its base's default. A record
 * the chain sets nothing in is left out.
 */
export interface WuwaMaterial {
  kind: WuwaPassKind;
  base: string;
  path: string;
  shadingModel: string;
  blendMode: string;
  twoSided: boolean;
  alphaCutoff: number;
  renderQueue: number;
  // Static switches set along the chain; an absent one takes the base's default, which the cook
  // does not carry (the family's defaults, from the shader dump)
  switches?: Readonly<Record<string, boolean>>;
  scalars?: Readonly<Record<string, number>>;
  // RGBA
  vectors?: Readonly<Record<string, readonly number[]>>;
  textures?: Readonly<Record<string, WuwaTextureRef>>;
}

/** `<id>/materials.json`. */
export interface WuwaMaterials {
  version: number;
  id: string;
  role: string;
  bodyType: string;
  // Relative to this file
  model: string;
  vertexStreams: Readonly<Record<string, string>>;
  // The base materials used, each `_materials/<base>.json`
  bases: string[];
  sections: WuwaSection[];
  materials: Readonly<Record<string, WuwaMaterial>>;
}

/** `_materials/<base>.json`: a base material's parameter defaults, by name. */
export interface WuwaBaseMaterial {
  version: number;
  name: string;
  scalars: Readonly<Record<string, number>>;
  vectors: Readonly<Record<string, readonly number[]>>;
}

export function wuwaBaseMaterialFile(base: string): string {
  return `_materials/${base}.json`;
}
