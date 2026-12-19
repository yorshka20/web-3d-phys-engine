import type { CookedGarment, CookedWardrobeIndex } from '@ecs/wardrobe/cooked';
import type { WardrobeBody } from '@ecs/wardrobe/outfit';
import type { HGRPPreset } from './preset';

export const HGRP_WARDROBE_SCHEMA = 1;
export const HGRP_WARDROBE_COOK = 'hgrp-cook wardrobe';

/**
 * A character as a body a wardrobe is worn on (`<character>/wardrobe.json`). `rig`: the wardrobe
 * that fits it (`_wardrobe/<rig>/`), shared by every character whose joints stand alike and whose
 * neck ends in the same ring. `body`: the mesh nodes that are its body and its own clothes; its
 * head, hair and what it carries are none of a wardrobe's.
 */
export interface HGRPWardrobeBody {
  schemaVersion: number;
  rig: string;
  body: WardrobeBody;
  // Its body skin's colour, linear: the mean of its base colour map where the body shows
  skinTone?: readonly [number, number, number];
}

/** A rig's catalog (`_wardrobe/<rig>/index.json`). */
export type HGRPWardrobeIndex = CookedWardrobeIndex;

/**
 * A model of a wardrobe (`_wardrobe/<rig>/<id>/preset.json`): bound to the rig's joints, shaded
 * by HGRP materials whatever game it came from, worn as its garments.
 */
export interface HGRPWardrobePreset extends HGRPPreset {
  garments: readonly CookedGarment[];
  // Its own skin's colour as `HGRPWardrobeBody.skinTone`, where it shows skin
  skinTone?: readonly [number, number, number];
  // The wearer's skin where this model meets it, of a model fitted to one character: what its
  // skin is matched to in place of the wearer's tone over its whole body
  wearerTone?: readonly [number, number, number];
}

export const hgrpWardrobeIndexPath = (rig: string) => `_wardrobe/${rig}/index.json`;

export function hgrpWardrobeFiles(rig: string, id: string) {
  const dir = `_wardrobe/${rig}/${id}`;
  return { model: `${dir}/${id}.glb`, preset: `${dir}/preset.json`, textures: `${dir}/textures/` };
}
