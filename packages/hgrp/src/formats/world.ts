// The world model's own weapons (`<actor>/world/index.json`, scripts/hgrp/convert.mjs
// convertWorldWeapons): models the client's WeaponComponent carries on the character apart
// from the equipped weapon, each with its Animator's base layer.
export const HGRP_WORLD_WEAPONS_SCHEMA_VERSION = 1;

export interface HGRPWorldWeaponMount {
  // MountPoint name, as battle.json's mountSockets know it
  mountPoint: string;
  node: string | null;
  // On a node of the world model only, which the glb lacks: carried below the model root at
  // this column-major transform from the root's Unity frame (its prefab default)
  fromRoot?: number[];
}

export interface HGRPAnimatorCondition {
  mode: 'If' | 'IfNot' | 'Greater' | 'Less' | 'Equals' | 'NotEqual';
  parameter: string;
  threshold: number;
}

export interface HGRPWorldWeaponAnimator {
  entry: string;
  parameters: { name: string; hash: number; type: string; default: number | boolean }[];
  states: {
    path: string;
    // Path below `world/` of the baked clip; null for a state without one
    clip: string | null;
    clipName: string | null;
    loop: boolean;
    speed: number;
  }[];
  // `from` '*' is AnyState
  transitions: {
    from: string;
    to: string;
    conditions: HGRPAnimatorCondition[];
    exitTime?: number;
    duration: number;
    fixedDuration: boolean;
    offset: number;
  }[];
}

export interface HGRPWorldWeaponRow {
  name: string;
  weaponIndex: number;
  show: { idle: boolean; fight: boolean };
  // Null: on another weapon (mountToWeapon), which has no counterpart here
  mount: { idle: HGRPWorldWeaponMount | null; fight: HGRPWorldWeaponMount | null };
  // Paths below `world/`
  model: string;
  preset: string;
  animator: HGRPWorldWeaponAnimator | null;
}

export interface HGRPWorldWeaponFile {
  schemaVersion: typeof HGRP_WORLD_WEAPONS_SCHEMA_VERSION;
  weapons: HGRPWorldWeaponRow[];
}
