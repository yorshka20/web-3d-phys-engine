import type { Rgb } from '@renderer/params/schema';
import type { ProceduralMaterial } from '@renderer/material/procedural';

// The stage's procedural looks: no asset behind any of them. Colours linear. Each user names its
// own material key (a key's GPU resources belong to the entity that first draws it)

/** Leaf colour sets a leaf look's palette is picked from. */
export const LEAF_PALETTES = {
  autumn: [
    [0.42, 0.3, 0.03],
    [0.5, 0.18, 0.02],
    [0.3, 0.12, 0.03],
    [0.55, 0.4, 0.05],
  ],
  summer: [
    [0.06, 0.2, 0.02],
    [0.12, 0.28, 0.03],
    [0.18, 0.32, 0.05],
  ],
  maple: [
    [0.55, 0.04, 0.02],
    [0.7, 0.12, 0.02],
    [0.4, 0.02, 0.02],
    [0.62, 0.26, 0.02],
  ],
  ginkgo: [
    [0.72, 0.55, 0.04],
    [0.62, 0.48, 0.03],
    [0.8, 0.66, 0.1],
  ],
  mixed: [
    [0.12, 0.25, 0.03],
    [0.42, 0.3, 0.03],
    [0.55, 0.06, 0.02],
    [0.72, 0.55, 0.04],
    [0.3, 0.12, 0.03],
    [0.2, 0.3, 0.04],
  ],
} as const satisfies Record<string, readonly Rgb[]>;

export type LeafPalette = keyof typeof LEAF_PALETTES;
export const LEAF_PALETTE_NAMES = Object.keys(LEAF_PALETTES) as LeafPalette[];

export function leafPaletteColors(name: LeafPalette): [number, number, number][] {
  return LEAF_PALETTES[name].map((color: Rgb): [number, number, number] => [
    color[0],
    color[1],
    color[2],
  ]);
}

export function hgrpSnowLook(materialKey: string): ProceduralMaterial {
  return {
    materialType: 'procedural',
    materialKey,
    shape: 'snowflake',
    params: { roughness: 0.35, transmission: 0.6 },
    doubleSided: true,
  };
}

export function hgrpLeafLook(
  materialKey: string,
  palette: LeafPalette = 'mixed',
): ProceduralMaterial {
  return {
    materialType: 'procedural',
    materialKey,
    shape: 'leaf',
    params: { palette: leafPaletteColors(palette) },
    doubleSided: true,
  };
}
