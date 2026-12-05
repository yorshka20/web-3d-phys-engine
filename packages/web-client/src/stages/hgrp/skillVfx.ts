import { quat } from 'gl-matrix';
import { SkillCastComponent } from '@ecs/components/combat/SkillCastComponent';
import { StateSkillsComponent } from '@ecs/components/combat/StateSkillsComponent';
import {
  type LoadedSkillEffect,
  type SkillEffectAction,
  type SkillEffectMount,
  type SkillEffectPlacement,
  SkillEffectsComponent,
} from '@ecs/components/rendering/SkillEffectsComponent';
import type { World } from '@ecs/core/ecs/World';
import { ACTION_STATES } from '@animation/locomotion/graph';
import { nodePaths } from '@animation/rig';
import type { GLTFModel } from '@renderer/assets/GltfModel';
import type { HGRPBattle, HGRPMountSocket, HGRPSkillAction } from './battleData';
import type { HGRPStageCharacter } from './characters';
import { loadHGRPEffect } from './vfx';

// The effects of a controlled character's skills (`<actor>/battle.json`, scripts/hgrp/battle.mjs):
// the EffectActions on the timelines of the skills its actions cast become its
// SkillEffectsComponent, which SkillEffectSystem plays as the cast the SkillCastComponent reports
// runs. The control mode's graph is the action layer: its action states cast the battle data's
// skills (StateSkillsComponent) — an attack segment the normal attack list's skill of the same
// place, the skill state the normal skill, a dodge or a dash the dodge skill.
//
// An action is read through the client's EffectManager.CreateEffectByCfg for the cases the
// viewer can stand for; an action it cannot (a target other than the caster, a mount on a world
// weapon or the camera, a value from a blackboard, ...) is left out and counted, never guessed.
// Actions nested in branch actions are not in the cooked timeline at all.

// BattleNormalEffect counts its unpack delays in frames of 1/30 s
const EFFECT_FRAME_RATE = 30;

// battle.json's effect action configuration (EffectActionCfg), the fields read here
interface EffectActionCfg {
  fxType: number;
  moveType: number;
  mountPoint: number;
  useWeaponMountPoint: boolean;
  rotType: number;
  rotMountPoint: number;
  rotUseWeaponMountPoint: boolean;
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

interface EffectActionData extends Record<string, unknown> {
  targetSettings: { targetSource: number };
  effectSource: { targetSource: number };
  effectActionCfg: EffectActionCfg;
}

/** A character's skill effects, resolved on its model and loaded. */
export interface HGRPSkillVfx {
  byState: Record<string, string>;
  bySkill: Map<string, SkillEffectAction[]>;
  effects: Map<string, LoadedSkillEffect>;
}

const battleLoads = new Map<string, Promise<HGRPBattle | undefined>>();

function battleOf(character: HGRPStageCharacter): Promise<HGRPBattle | undefined> {
  const { battleUrl } = character.source;
  if (!battleUrl) return Promise.resolve(undefined);
  let load = battleLoads.get(character.assetId);
  if (!load) {
    load = fetch(battleUrl)
      .then((response) => {
        if (!response.ok) throw new Error(`${battleUrl}: HTTP ${response.status}`);
        return response.json() as Promise<HGRPBattle>;
      })
      .then((battle) => {
        if (battle.schemaVersion !== 2) {
          console.warn(
            `[hgrp] ${character.label}: battle.json schema ${battle.schemaVersion}, expected 2 ` +
              `(re-run scripts/hgrp/convert.mjs --battle-only); no skill effects`,
          );
          return undefined;
        }
        return battle;
      });
    load.catch(() => battleLoads.delete(character.assetId));
    battleLoads.set(character.assetId, load);
  }
  return load;
}

/** The skill each action state of the control mode's graph casts. */
function skillsByState(bundle: HGRPBattle['bundle']): Record<string, string> {
  const byState: Record<string, string> = {};
  const attacks = bundle.normalAttackList;
  if (Array.isArray(attacks)) {
    attacks.forEach((skill, segment) => {
      if (typeof skill === 'string') byState[ACTION_STATES.attack(segment)] = skill;
    });
  }
  if (typeof bundle.normalSkillId === 'string') {
    byState[ACTION_STATES.skill] = bundle.normalSkillId;
  }
  if (typeof bundle.dodgeSkillId === 'string') {
    const dodges = [
      ACTION_STATES.dodgeBack,
      ACTION_STATES.dodgeForward,
      ACTION_STATES.dash('l'),
      ACTION_STATES.dash('r'),
    ];
    for (const state of dodges) byState[state] = bundle.dodgeSkillId;
  }
  return byState;
}

/**
 * Loads the effects of the skills `character`'s actions cast, resolved on `model`. Never
 * rejects: without battle data or a model there are none, an effect that fails to load is
 * logged and left out.
 */
export async function loadHGRPSkillVfx(
  character: HGRPStageCharacter,
  model: GLTFModel | undefined,
): Promise<HGRPSkillVfx | undefined> {
  let battle: HGRPBattle | undefined;
  try {
    battle = await battleOf(character);
  } catch (error) {
    console.error(`[hgrp] ${character.label}: battle.json failed to load`, error);
    return undefined;
  }
  if (!battle || !model?.nodes || !model.roots) return undefined;
  if (!battle.mountSockets) {
    console.warn(`[hgrp] ${character.label}: battle.json has no mount points; no skill effects`);
    return undefined;
  }
  const reader = new EffectActionReader(battle, model);
  const byState = skillsByState(battle.bundle);
  const bySkill = new Map<string, SkillEffectAction[]>();
  for (const skillId of new Set(Object.values(byState))) {
    const skill = battle.skills[skillId];
    if (!skill) continue;
    const { frameRate } = skill;
    bySkill.set(
      skillId,
      skill.actions.flatMap((action) => {
        const read = action.kind === 'effect' ? reader.read(action, frameRate) : undefined;
        return read ? [read] : [];
      }),
    );
  }
  const effects = new Map<string, LoadedSkillEffect>();
  const names = new Set([...bySkill.values()].flatMap((actions) => actions.map((a) => a.effect)));
  await Promise.all(
    [...names].map((name) =>
      loadHGRPEffect(name)
        .then(({ effect, resources }) => void effects.set(name, { effect, resources }))
        .catch((error: unknown) => {
          console.error(`[hgrp] ${character.label}: skill effect ${name} failed to load`, error);
        }),
    ),
  );
  if (reader.skipped.size > 0) {
    console.log(
      `[hgrp] ${character.label}: skill effect actions left out —`,
      Object.fromEntries(reader.skipped),
    );
  }
  return { byState, bySkill, effects };
}

/**
 * Gives `character`'s entity its skill effects, cast from its control-mode graph's action
 * states. Effects it spawned under an earlier control stay with it.
 */
export function attachHGRPSkillVfx(
  world: World,
  character: HGRPStageCharacter,
  skills: HGRPSkillVfx | undefined,
): void {
  const entity = character.entity;
  if (!entity || !skills) return;
  if (!entity.tryGetComponent(SkillCastComponent)) {
    entity.addComponent(world.createComponent(SkillCastComponent, {}));
  }
  const held = entity.tryGetComponent(SkillEffectsComponent);
  if (held) {
    held.bySkill = skills.bySkill;
    held.effects = skills.effects;
  } else {
    const component = world.createComponent(SkillEffectsComponent, {
      bySkill: skills.bySkill,
    }) as SkillEffectsComponent;
    component.effects = skills.effects;
    entity.addComponent(component);
  }
  entity.addComponent(world.createComponent(StateSkillsComponent, { byState: skills.byState }));
}

/** Stops casting from `character`'s graph: a cast going on ends there. */
export function detachHGRPSkillVfx(character: HGRPStageCharacter): void {
  const entity = character.entity;
  if (!entity?.tryGetComponent(StateSkillsComponent)) return;
  entity.removeComponent(StateSkillsComponent.componentName);
  entity.tryGetComponent(SkillCastComponent)?.end();
}

// The caster itself: the viewer has no other entity to target
const SELF_SOURCES = ['Source', 'Owner', 'MainCharacter'];

/** Reads effect actions into SkillEffectSystem's terms, counting what it leaves out by reason. */
class EffectActionReader {
  readonly skipped = new Map<string, number>();
  private readonly nodes: Map<string, number>;
  private readonly root: number;

  constructor(
    private readonly battle: HGRPBattle,
    model: GLTFModel,
  ) {
    this.nodes = nodePaths(model.nodes!, model.roots!);
    this.root = model.roots![0];
  }

  read(
    action: Extract<HGRPSkillAction, { kind: 'effect' }>,
    frameRate: number,
  ): SkillEffectAction | undefined {
    const result = this.resolve(action);
    if (typeof result === 'string') {
      this.skipped.set(result, (this.skipped.get(result) ?? 0) + 1);
      return undefined;
    }
    const { placement, cfg } = result;
    return {
      effect: action.effect!,
      start: action.start / frameRate,
      end: action.end / frameRate,
      placement,
      release: {
        byAction: cfg.releaseByAction,
        interruptTime: cfg.interruptTime,
        unpackPosition: cfg.unpackFollowTargetOnRelease,
        unpackRotation: cfg.unpackFollowTargetRotOnRelease,
      },
    };
  }

  private value(enumName: string, name: string): number {
    const value = this.battle.enums[enumName]?.[name];
    if (value === undefined) throw new Error(`[hgrp] battle.json enum ${enumName} has no ${name}`);
    return value;
  }

  private nameOf(enumName: string, value: number): string {
    const values = this.battle.enums[enumName] ?? {};
    return Object.keys(values).find((name) => values[name] === value) ?? String(value);
  }

  // The placement, or why the action is left out
  private resolve(
    action: Extract<HGRPSkillAction, { kind: 'effect' }>,
  ): { placement: SkillEffectPlacement; cfg: EffectActionCfg } | string {
    const data = action.data as EffectActionData;
    const cfg = data.effectActionCfg;
    if (!action.effect) return 'no effect name';
    const asset = this.battle.effects[action.effect] as { prefab?: string } | null | undefined;
    if (!asset?.prefab) return 'no effect prefab (entity VFX or no asset)';
    for (const source of [data.targetSettings.targetSource, data.effectSource.targetSource]) {
      const name = this.nameOf('TargetSource', source);
      if (!SELF_SOURCES.includes(name)) return `targets ${name}, not the caster`;
    }
    if (cfg.usePositionOffsetBB || cfg.useSelfRotationBB || cfg.useScaleBB) {
      return 'a value from a blackboard';
    }
    if (cfg.useCameraViewportAnchor) return 'anchored to the camera viewport';

    const fxType = this.nameOf('BattleEffectType', cfg.fxType);
    const moveType = this.nameOf('EffectMoveType', cfg.moveType);
    // A weapon effect follows its mount whatever its move type, looking along world +z
    // (EffectManager.CreateEffectByCfg, BattleEffectType.WeaponVfx)
    const weapon = fxType === 'WeaponVfx';
    if (!weapon && fxType !== 'Normal') return `effect type ${fxType}`;
    if (!weapon && !['Stationary', 'FollowTarget', 'FollowSource'].includes(moveType)) {
      return `move type ${moveType}`;
    }
    const follow = weapon || moveType !== 'Stationary';
    if (cfg.useWeaponMountPoint) return 'mounted on a world weapon';
    const mount = this.mount(cfg.mountPoint);
    if (typeof mount === 'string') return mount;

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
    let rotationMount = mount;
    if (rotation === 'rotationMount' || direction === 'rotationMount') {
      if (cfg.rotUseWeaponMountPoint) return 'rotation from a world weapon';
      const resolved = this.mount(cfg.rotMountPoint);
      if (typeof resolved === 'string') return `rotation ${resolved}`;
      rotationMount = resolved;
    }

    return {
      cfg,
      placement: {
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
        selfRotation: unityEuler(cfg.selfRotation),
        scale: [cfg.scale.x, cfg.scale.y, cfg.scale.z],
      },
    };
  }

  private rootMount(): SkillEffectMount {
    return this.socketMount(this.battle.mountSockets!.root)!;
  }

  // A MountPoint on the model: None (the entity root) and ModelRoot stand on the model root
  private mount(value: number): SkillEffectMount | string {
    const name = this.nameOf('MountPoint', value);
    if (name === 'None' || name === 'ModelRoot') return this.rootMount();
    const sockets = this.battle.mountSockets!;
    const socket = sockets.byMountPoint[name];
    if (socket === undefined) return `mount point ${name} not in the template`;
    if (socket === null) return `mount point ${name} not in the glb`;
    return this.socketMount(socket) ?? `mount point ${name}: node ${socket.node} not in the model`;
  }

  private socketMount(socket: HGRPMountSocket): SkillEffectMount | undefined {
    const node = socket.node === '' ? this.root : this.nodes.get(socket.node);
    return node === undefined ? undefined : { node, local: Float32Array.from(socket.socket) };
  }
}

// Unity's Quaternion.Euler (z, then x, then y, degrees), mirrored into the engine's frame
function unityEuler({ x, y, z }: { x: number; y: number; z: number }): quat {
  const rad = Math.PI / 180;
  const qx = quat.setAxisAngle(quat.create(), [1, 0, 0], x * rad);
  const qy = quat.setAxisAngle(quat.create(), [0, 1, 0], y * rad);
  const qz = quat.setAxisAngle(quat.create(), [0, 0, 1], z * rad);
  const q = quat.multiply(quat.create(), qy, quat.multiply(quat.create(), qx, qz));
  return quat.set(q, q[0], -q[1], -q[2], q[3]);
}
