import type { HGRPPresetMaterial } from '../formats/preset';

/**
 * The joints every model of a rig's wardrobe has and the character with them: its main skeleton.
 * A wardrobe model's other joints (a skirt's chain) are its own.
 */
export const followsHGRPBody = (joint: string): boolean =>
  joint === 'Root' || joint.startsWith('Bip001');

const SKIN_SHADER = 'HGRP/CharacterNPR_Skin';

export const isHGRPSkin = (material: HGRPPresetMaterial): boolean =>
  material.shader === SKIN_SHADER;

const encoded = (linear: number) =>
  linear <= 0.0031308 ? linear * 12.92 : 1.055 * linear ** (1 / 2.4) - 0.055;

/**
 * A skin material's `_BaseColor` that shows `skin`, a worn model's own skin tone, as `wearer`'s:
 * the material's own colour times the ratio of the two tones. `_BaseColor` is a display-encoded
 * colour (render/material/primitives.ts) and the tones are linear, so the ratio is encoded.
 */
export function hgrpSkinMatch(
  baseColor: readonly number[],
  wearer: readonly number[],
  skin: readonly number[],
): [number, number, number, number] {
  const channel = (k: number) => (baseColor[k] ?? 1) * encoded(wearer[k] / skin[k]);
  return [channel(0), channel(1), channel(2), baseColor[3] ?? 1];
}
