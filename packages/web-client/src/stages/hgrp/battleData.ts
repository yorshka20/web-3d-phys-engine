// `<character>/battle.json` (scripts/hgrp/battle.mjs): the world side of a character, cooked from
// the export's `battle/` folder. Raw game data stays in the client's own field names (`data`,
// `bundle`, `movement.data`); the viewer interprets it where it is consumed.

// One timeline action of a skill, on the skill's frame clock (`HGRPSkill.frameRate`). Frames
// are [start, end): an action is active while start <= frame < end.
export type HGRPSkillAction =
  | {
      kind: 'animation';
      start: number;
      end: number;
      // Montage name in `HGRPBattle.montages`
      montage: string;
      // PlayAnimationWithStep: the montage plays in steps the skill drives
      withStep: boolean;
      blendDuration: number;
      blendOut: number;
      duration: number;
      playbackSpeed: number;
      startTime: number;
      exitToIdle: boolean;
    }
  | {
      // ComboCacheAction: a command given in this window is held and cast when the skill allows
      kind: 'comboCache';
      start: number;
      end: number;
      // ComboCacheAction.Data.mappingDataList verbatim: `cmdType` (BattleCommandType), `skillId`, ...
      mappings: { cmdType: number; skillId: string; [field: string]: unknown }[];
    }
  | {
      // AllowNextSkillAction: these skills may interrupt this one in this window
      kind: 'allowNext';
      start: number;
      end: number;
      skills: string[];
    }
  | {
      kind: 'effect';
      start: number;
      end: number;
      // effectActionCfg.effectName: a `_vfx` library effect (or entity VFX, see HGRPBattle.effects)
      effect: string | undefined;
      // EffectAction.EffectActionData verbatim, minus the action header fields
      data: Record<string, unknown>;
    }
  | {
      kind: 'weaponVisible';
      start: number;
      end: number;
      data: Record<string, unknown>;
    }
  | {
      // DamageAction: the hit frames
      kind: 'damage';
      start: number;
      end: number;
    };

export interface HGRPSkill {
  // Timeline frames per second (SkillData.get_duration: durationFrame / 30)
  frameRate: number;
  durationFrame: number;
  exclusiveFrame: number;
  canMove: boolean;
  canCastInAir: boolean;
  characterReturnToIdle: boolean;
  dontInterruptCombo: boolean | undefined;
  blackboard: unknown;
  // The top-level timeline actions of the kinds above, by start frame
  actions: HGRPSkillAction[];
  // Every other top-level action type, with its count (not carried)
  otherActions: Record<string, number>;
  // EffectActions inside branch actions (IfElse, Switch, ...), not carried
  nestedEffects: number;
}

export interface HGRPMontageClip {
  clip: string;
  // The clip folder holding it, as the asset manifest names folders (`laevat`, `_common/lady`)
  folder: string | null;
  length: number;
  humanoid: boolean;
}

export interface HGRPMontage {
  kind: 'clip' | 'sequence';
  // `main` for a clip montage; `start` / `loop` / `end` for a sequence
  clips: Record<string, HGRPMontageClip>;
  transitionDuration: number;
  fixedDuration: boolean;
  autoBlendOut: boolean;
  blendOutTime: number;
  layerIndex: number;
}

// A MountPoint placed on the converted glb (scripts/hgrp/vfx-mounts.mjs `place`)
export interface HGRPMountSocket {
  // The glb node, by its path of names below the scene ('' = the scene's first root)
  node: string;
  // From that node's frame to the Unity node's (the frame an effect is authored in), column-major 4x4
  socket: number[];
}

export interface HGRPBattle {
  schemaVersion: 2;
  // The entity template's id (`chr_0038_purrche`): the key of per-character gameplay settings
  // (AIFollowSetting.followSetting)
  templateId: string;
  bodyType: {
    value: number;
    // BodyType enum name (`Lady`)
    name: string;
    // The `_common/<clipSet>` locomotion set
    clipSet: string;
    // BodyTypeConfigTable entry (camera offsets, `_bodyScale`)
    config: Record<string, unknown>;
  };
  // CharacterMovementComponentData: `data` = movementData (per-character multipliers), and the
  // collision proxy. The MovementSetting itself is `_global/movement.json`.
  movement: {
    data: Record<string, unknown>;
    proxyShape: { height: number; radius: number };
  } | null;
  // MountPoint enum name -> model node name ('' when the template leaves it unset)
  mountPoints: Record<string, string>;
  // The mount points on the converted glb: the model root (MountPoint.None / ModelRoot), and each
  // that names a node; null with the reason in `unplaced` where the glb lacks the node (the
  // template is the world model's). Null when the cook found no converted glb.
  mountSockets: {
    root: HGRPMountSocket;
    byMountPoint: Record<string, HGRPMountSocket | null>;
    unplaced: Record<string, string>;
  } | null;
  // The enums the effect actions' numbers are read through, by C# name: name -> value
  enums: Record<string, Record<string, number>>;
  // AbilitySystemData.skillDataBundle verbatim: normalAttackList, normalSkillId, dodgeSkillId,
  // ultimateSkillId, comboSkillId, defaultCmdMapping, ...
  bundle: Record<string, unknown>;
  skills: Record<string, HGRPSkill>;
  // The montages the skills' animation actions play
  montages: Record<string, HGRPMontage>;
  // Montages named by skills of another character, which this AnimationConfig does not have
  missingMontages: string[];
  // Effect name -> the export's resolution (`{prefab}` / `{entityVfx}`, null: no asset)
  effects: Record<string, unknown>;
}
