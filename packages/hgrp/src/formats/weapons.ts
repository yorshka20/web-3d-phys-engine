import type { GLTFDocumentEdits } from '@renderer/assets/gltfEdits';
import type { HGRPPreset } from '@renderer/material/hgrp/descriptor';

// _weapons/index.json, as scripts/hgrp/convert.mjs writes it: every equippable weapon of the
// client's WeaponBasicTable
export interface HGRPWeaponIndex {
  weapons: Record<
    string,
    {
      type: string;
      rarity: number;
      name: { en: string; cn: string };
      // The weapon model folder: two weapons may share one (`wpn_funnel_0008` / `_0010` swap
      // prefabs in the client's table)
      model: string;
      signatureOf: string[];
    }
  >;
}

// A weapon's max-refinement variant as the converter writes it: edits of the model, and the
// materials they bring in
export interface HGRPWeaponRefined extends GLTFDocumentEdits {
  preset: Pick<HGRPPreset, 'materials'>;
}

// _weapons/<model>/effects.json, as scripts/hgrp/vfx-weapons.mjs writes it
export interface HGRPWeaponEffectPlacement {
  // The library effect
  effect: string;
  // The effect's root in the prefab
  node: string;
  // The root's frame in the weapon model's space, column-major (its scale stays in the effect)
  local: number[];
}

export const HGRP_WEAPON_EFFECTS_SCHEMA_VERSION = 1;

export interface HGRPWeaponEffectsFile {
  schemaVersion: typeof HGRP_WEAPON_EFFECTS_SCHEMA_VERSION;
  model: string;
  base: HGRPWeaponEffectPlacement[];
  // The refined variant's: the base ones it keeps and the ones it adds
  refined: HGRPWeaponEffectPlacement[];
}
