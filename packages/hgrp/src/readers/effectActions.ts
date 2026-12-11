import { mat4 } from 'gl-matrix';
import { unityRotation } from '../frames';
import type {
  SkillEffectAction,
  SkillEffectFrame,
  SkillEffectMount,
  SkillEffectPlacement,
} from '@ecs/components/rendering/SkillEffectsComponent';
import { nodePaths } from '@animation/rig';
import type { GLTFModel } from '@renderer/assets/GltfModel';
import type { HGRPBattle, HGRPMountSocket, HGRPSkillAction } from '../formats/battle';

// Effect actions (EffectAction, and the EffectActionCfg lists of a projectile) read into
// SkillEffectSystem's terms, on the host that plays them: a character, its MountPoints on its
// glb, or an entity its skills spawned, whose model is not in the export, standing on its root.
//
// An action is read for the cases the viewer can stand for (where its effect mounts, how it is
// placed and when it lets go; one that follows the camera stands in its view); an action it
// cannot (a target other than the host, a mount on a world weapon, a value from a blackboard,
// ...) is left out and counted, never guessed.

// An effect's unpack delays count frames of 1/30 s
const EFFECT_FRAME_RATE = 30;

// battle.json's effect action configuration (EffectActionCfg), the fields read here
export interface EffectActionCfg {
  effectName: string;
  fxType: number;
  moveType: number;
  mountPoint: number;
  useWeaponMountPoint: boolean;
  weaponIndex: number;
  weaponMountPoint: number;
  rotType: number;
  rotMountPoint: number;
  rotUseWeaponMountPoint: boolean;
  rotWeaponIndex: number;
  rotWeaponMountPoint: number;
  directionRef: number;
  revertDir: boolean;
  useTargetRotation: boolean;
  positionOffset: { x: number; y: number; z: number };
  usePositionOffsetBB: boolean;
  offsetDir: number;
  offsetDirRevert: boolean;
  selfRotation: { x: number; y: number; z: number };
  useSelfRotationBB: boolean;
  scale: { x: number; y: number; z: number };
  useScaleBB: boolean;
  grounded: boolean;
  followGrounded: boolean;
  useCameraViewportAnchor: boolean;
  releaseByAction: boolean;
  interruptTime: number;
  unpackFollowTargetOnRelease: boolean;
  unpackFollowTargetRotOnRelease: boolean;
  unpackPosDelayFrame: number;
  unpackRotDelayFrame: number;
}

export interface EffectActionData extends Record<string, unknown> {
  targetSettings: { targetSource: number };
  effectSource: { targetSource: number };
  effectActionCfg: EffectActionCfg;
}

/** Where a host's MountPoints stand, by enum name, and its root (MountPoint.None / ModelRoot). */
export interface HGRPMounts {
  root: SkillEffectMount;
  // The mount, or why the host has none there
  mount(name: string): SkillEffectMount | string;
}

/** The MountPoints of a character on its converted glb (battle.json `mountSockets`). */
export function characterMounts(battle: HGRPBattle, model: GLTFModel): HGRPMounts | undefined {
  const sockets = battle.mountSockets;
  if (!sockets || !model.nodes || !model.roots) return undefined;
  const nodes = nodePaths(model.nodes, model.roots);
  const rootNode = model.roots[0];
  const mountOf = (socket: HGRPMountSocket): SkillEffectMount | undefined => {
    const node = socket.node === '' ? rootNode : nodes.get(socket.node);
    return node === undefined ? undefined : { node, local: Float32Array.from(socket.socket) };
  };
  const root = mountOf(sockets.root);
  if (!root) return undefined;
  return {
    root,
    mount(name) {
      if (name === 'None' || name === 'ModelRoot') return root;
      const socket = sockets.byMountPoint[name];
      if (socket === undefined) return `mount point ${name} not in the template`;
      if (socket === null) return `mount point ${name} not in the glb`;
      return mountOf(socket) ?? `mount point ${name}: node ${socket.node} not in the model`;
    },
  };
}

/**
 * The MountPoints of an entity a skill spawned: its root alone (an ability entity's model and
 * its mount points are not in the export).
 */
export const ROOT_MOUNTS: HGRPMounts = {
  root: { node: 0, local: mat4.create() },
  mount(name) {
    if (name === 'None' || name === 'ModelRoot') return ROOT_MOUNTS.root;
    return `mount point ${name} on a spawned entity's model (not exported)`;
  },
};

/** battle.json's enums (`HGRPBattle.enums`), by C# name. */
export class HGRPEnums {
  constructor(private readonly battle: HGRPBattle) {}

  value(enumName: string, name: string): number {
    const value = this.battle.enums[enumName]?.[name];
    if (value === undefined) throw new Error(`[hgrp] battle.json enum ${enumName} has no ${name}`);
    return value;
  }

  nameOf(enumName: string, value: number): string {
    const values = this.battle.enums[enumName] ?? {};
    return Object.keys(values).find((name) => values[name] === value) ?? String(value);
  }
}

/** Counts what a reader leaves out, by reason. */
export class Skips {
  readonly counts = new Map<string, number>();

  add(reason: string): undefined {
    this.counts.set(reason, (this.counts.get(reason) ?? 0) + 1);
    return undefined;
  }
}

// The TargetSources that name the host itself: for a character every one the viewer can stand
// for (it has no other entity to target); for an entity a skill spawned, its owner alone (its
// source is the character)
export const SELF_SOURCES = {
  character: ['Source', 'Owner', 'MainCharacter'],
  spawned: ['Owner'],
} as const;

/** Reads effect actions into SkillEffectSystem's terms, counting what it leaves out by reason. */
export class EffectActionReader {
  private readonly enums: HGRPEnums;

  constructor(
    private readonly battle: HGRPBattle,
    private readonly mounts: HGRPMounts,
    private readonly selfSources: readonly string[],
    readonly skips = new Skips(),
  ) {
    this.enums = new HGRPEnums(battle);
  }

  /** An EffectAction of a skill's timeline. */
  read(
    action: Extract<HGRPSkillAction, { kind: 'effect' }>,
    frameRate: number,
  ): SkillEffectAction | undefined {
    const data = action.data as EffectActionData;
    for (const source of [data.targetSettings.targetSource, data.effectSource.targetSource]) {
      const name = this.nameOf('TargetSource', source);
      if (!this.selfSources.includes(name)) return this.skips.add(`targets ${name}, not the host`);
    }
    if (!action.effect) return this.skips.add('no effect name');
    return this.readCfg(
      action.effect,
      data.effectActionCfg,
      action.start / frameRate,
      action.end / frameRate,
    );
  }

  /** An effect configuration played from `start` to `end` seconds of the host's cast. */
  readCfg(
    effect: string,
    cfg: EffectActionCfg,
    start: number,
    end: number,
  ): SkillEffectAction | undefined {
    const result = this.resolve(effect, cfg);
    if (typeof result === 'string') return this.skips.add(result);
    return {
      effect,
      start,
      end,
      placement: result,
      release: {
        byAction: cfg.releaseByAction,
        interruptTime: cfg.interruptTime,
        unpackPosition: cfg.unpackFollowTargetOnRelease,
        unpackRotation: cfg.unpackFollowTargetRotOnRelease,
      },
    };
  }

  private value(enumName: string, name: string): number {
    return this.enums.value(enumName, name);
  }

  private nameOf(enumName: string, value: number): string {
    return this.enums.nameOf(enumName, value);
  }

  // The placement, or why the effect is left out
  private resolve(effect: string, cfg: EffectActionCfg): SkillEffectPlacement | string {
    const asset = this.battle.effects[effect] as { prefab?: string } | null | undefined;
    if (!asset?.prefab) return 'no effect prefab (entity VFX or no asset)';
    if (cfg.usePositionOffsetBB || cfg.useSelfRotationBB || cfg.useScaleBB) {
      return 'a value from a blackboard';
    }
    if (cfg.useCameraViewportAnchor) return 'anchored to the camera viewport';

    const fxType = this.nameOf('BattleEffectType', cfg.fxType);
    const moveType = this.nameOf('EffectMoveType', cfg.moveType);
    // A weapon effect (BattleEffectType.WeaponVfx) follows its mount whatever its move type,
    // looking along world +z
    const weapon = fxType === 'WeaponVfx';
    if (!weapon && fxType !== 'Normal') return `effect type ${fxType}`;
    if (
      !weapon &&
      !['Stationary', 'FollowTarget', 'FollowSource', 'FollowCamera'].includes(moveType)
    ) {
      return `move type ${moveType}`;
    }
    const follow = weapon || moveType !== 'Stationary';
    // An effect that follows the camera stands in its view; its follow target is the camera
    const onCamera = !weapon && moveType === 'FollowCamera';
    let mount: SkillEffectFrame;
    if (onCamera) mount = 'camera';
    else if (cfg.useWeaponMountPoint)
      mount = this.weaponPoint(cfg.weaponIndex, cfg.weaponMountPoint);
    else {
      const resolved = this.mount(cfg.mountPoint);
      if (typeof resolved === 'string') return resolved;
      mount = resolved;
    }

    const rotFollows = cfg.rotType === this.value('EffectRotType', 'FollowTarget');
    const rotation: SkillEffectPlacement['rotation'] =
      follow && cfg.useTargetRotation ? 'mount' : rotFollows ? 'rotationMount' : 'spawn';
    const directionRef = this.nameOf('EffectDirectionType', cfg.directionRef);
    let direction: SkillEffectPlacement['direction'] | undefined;
    if (weapon || cfg.rotType !== this.value('EffectRotType', 'Stationary')) direction = 'world';
    else if (directionRef === 'Target' || directionRef === 'Source') direction = 'rotationMount';
    // From the caster to itself: no direction, the look is left as it was
    else if (directionRef === 'SourceToTarget' || directionRef === 'TargetToSource') {
      direction = 'none';
    }

    const offset: [number, number, number] = [
      -cfg.positionOffset.x,
      cfg.positionOffset.y,
      cfg.positionOffset.z,
    ];
    const hasOffset = offset.some((v) => v !== 0);
    const offsetDir = this.nameOf('OffsetDir', cfg.offsetDir);
    let offsetAlong: SkillEffectPlacement['offsetAlong'] = { kind: 'direction' };
    if (!follow && hasOffset && offsetDir !== 'Self') {
      if (offsetDir !== 'Source' && offsetDir !== 'Target') return `offset along ${offsetDir}`;
      offsetAlong = { kind: 'forward', of: this.rootMount() };
    }
    const needsDirection =
      rotation === 'spawn' || (!follow && hasOffset && offsetAlong.kind === 'direction');
    if (needsDirection && !direction) return `direction ${directionRef}`;
    // On the camera, the target its rotation and direction refer to is the camera; the source
    // is still the host
    const rotatesOnHost = !onCamera || directionRef === 'Source';
    let rotationMount = mount;
    if (rotatesOnHost && (rotation === 'rotationMount' || direction === 'rotationMount')) {
      if (cfg.rotUseWeaponMountPoint) {
        rotationMount = this.weaponPoint(cfg.rotWeaponIndex, cfg.rotWeaponMountPoint);
      } else {
        const resolved = this.mount(cfg.rotMountPoint);
        if (typeof resolved === 'string') return `rotation ${resolved}`;
        rotationMount = resolved;
      }
    }

    return {
      follow,
      mount,
      unpackPointAfter: follow ? cfg.unpackPosDelayFrame / EFFECT_FRAME_RATE : 0,
      unpackRotationAfter: follow ? cfg.unpackRotDelayFrame / EFFECT_FRAME_RATE : 0,
      offset,
      offsetAlong,
      offsetReversed: cfg.offsetDirRevert,
      grounded: follow ? cfg.followGrounded : cfg.grounded,
      rotation,
      rotationMount,
      direction: direction ?? 'none',
      directionReversed: cfg.revertDir,
      selfRotation: unityRotation(cfg.selfRotation),
      scale: [cfg.scale.x, cfg.scale.y, cfg.scale.z],
    };
  }

  private rootMount(): SkillEffectMount {
    return this.mounts.root;
  }

  // A mount point of the weapon `index` the host carries (WeaponMountPoint `value`)
  private weaponPoint(index: number, value: number): SkillEffectFrame {
    return { weapon: index, point: this.nameOf('WeaponMountPoint', value) };
  }

  // A MountPoint of the host, by value
  private mount(value: number): SkillEffectMount | string {
    return this.mounts.mount(this.nameOf('MountPoint', value));
  }
}
