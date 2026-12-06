// The world model's own weapons (`<actor>/world/index.json`, hgrp-cook convert
// convertWorldWeapons): models the character carries apart from the equipped weapon, each with its
// Animator's base layer.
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

/**
 * The base layer of a model's own Animator (a world weapon's, an entity model's), as the cook
 * writes it beside the model.
 */
export interface HGRPModelAnimator {
  entry: string;
  parameters: { name: string; hash: number; type: string; default: number | boolean }[];
  states: {
    path: string;
    // Path of the baked clip below the folder holding the model's own (`world/`, `_entities/`);
    // null for a state without one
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
  animator: HGRPModelAnimator | null;
}

export interface HGRPWorldWeaponFile {
  schemaVersion: typeof HGRP_WORLD_WEAPONS_SCHEMA_VERSION;
  weapons: HGRPWorldWeaponRow[];
}
