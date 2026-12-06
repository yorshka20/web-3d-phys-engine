import { mat4 } from 'gl-matrix';
import { Transform3DComponent } from '@ecs/components/physics/Transform3DComponent';
import { Mesh3DComponent } from '@ecs/components/physics/mesh/Mesh3DComponent';
import {
  type SkillWeaponParameterWrite,
  SkillWeaponComponent,
  type SkillWeaponTimeline,
} from '@ecs/components/combat/SkillWeaponComponent';
import { AnimGraphComponent } from '@ecs/components/rendering/AnimGraphComponent';
import type { SkillEffectMount } from '@ecs/components/rendering/SkillEffectsComponent';
import { SkeletonComponent } from '@ecs/components/rendering/SkeletonComponent';
import { SocketComponent } from '@ecs/components/rendering/SocketComponent';
import { VisibilityParentComponent } from '@ecs/components/rendering/VisibilityParentComponent';
import { WebGPU3DRenderComponent } from '@ecs/components/rendering/render/WebGPU3DRenderComponent';
import type { Entity } from '@ecs/core/ecs/Entity';
import type { World } from '@ecs/core/ecs/World';
import { WebGPURenderSystem } from '@ecs/systems/rendering/WebGPURenderSystem';
import type {
  AnimCompare,
  AnimCondition,
  AnimGraphDef,
  AnimNodeDef,
  AnimParamDef,
  AnimTransitionDef,
} from '@animation/graph/graph';
import { AnimGraphInstance, type AnimProgram, compileAnimGraph } from '@animation/graph/program';
import type { HGRPPreset } from '@renderer/material/hgrp/descriptor';
import { AssetLoader } from '@renderer/webGPU/core/AssetLoader';
import type { HGRPAnimatorParameterWrite, HGRPBattle } from '@hgrp/formats/battle';
import type { HGRPStageCharacter } from './characters';
import { HGRPEnums, type HGRPMounts } from '@hgrp/readers/effectActions';

// The world model's own weapons (`<actor>/world/`, scripts/hgrp/convert.mjs convertWorldWeapons):
// models the client's WeaponComponent carries on the character apart from the equipped weapon —
// minghe's horse, which his skills call in and ride. A skill shows and hides one by its index
// (CharWeaponVisibleAction) and drives its own Animator (CharWeaponAnimationAction); each becomes
// an entity carried on the character's MountPoint, playing its Animator's base layer as a graph,
// which SkillWeaponSystem drives from the character's cast.

interface HGRPWorldWeaponMount {
  // MountPoint name, as battle.json's mountSockets know it
  mountPoint: string;
  node: string | null;
  // On a node of the world model only, which the glb lacks: carried below the model root at
  // this column-major transform from the root's Unity frame (its prefab default)
  fromRoot?: number[];
}

interface HGRPWorldWeaponCondition {
  mode: 'If' | 'IfNot' | 'Greater' | 'Less' | 'Equals' | 'NotEqual';
  parameter: string;
  threshold: number;
}

interface HGRPWorldWeaponRow {
  name: string;
  weaponIndex: number;
  show: { idle: boolean; fight: boolean };
  // Null: on another weapon (mountToWeapon), which has no counterpart here
  mount: { idle: HGRPWorldWeaponMount | null; fight: HGRPWorldWeaponMount | null };
  // Paths below `world/`
  model: string;
  preset: string;
  animator: {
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
      conditions: HGRPWorldWeaponCondition[];
      exitTime?: number;
      duration: number;
      fixedDuration: boolean;
      offset: number;
    }[];
  } | null;
}

interface HGRPWorldWeaponFile {
  schemaVersion: 1;
  weapons: HGRPWorldWeaponRow[];
}

/** A world weapon resolved on its character and loaded: everything its entity needs. */
export interface HGRPWorldWeapon {
  name: string;
  assetId: string;
  mount: SkillEffectMount;
  program: AnimProgram | undefined;
  bySkill: Map<string, SkillWeaponTimeline>;
  shown: { idle: boolean; fight: boolean };
}

// The character's battle clips (`A_actor_<actor>_battle_*`) are its fight state's
const FIGHT_CLIP = /_battle_/;

const COMPARE: Record<string, AnimCompare> = {
  Greater: '>',
  Less: '<',
  Equals: '==',
  NotEqual: '!=',
};

/** The Animator's base layer as a graph: its states, AnyState's transitions and their own. */
function animatorGraph(
  name: string,
  animator: NonNullable<HGRPWorldWeaponRow['animator']>,
): AnimGraphDef {
  const params: Record<string, AnimParamDef> = {};
  const typeOf = new Map<string, string>();
  for (const parameter of animator.parameters) {
    typeOf.set(parameter.name, parameter.type);
    params[parameter.name] =
      parameter.type === 'Trigger'
        ? { type: 'trigger' }
        : parameter.type === 'Bool'
          ? { type: 'bool', default: parameter.default }
          : { type: 'float', default: parameter.default };
  }
  const states: Record<string, AnimNodeDef> = {};
  for (const state of animator.states) {
    states[state.path] =
      state.clipName === null
        ? { kind: 'empty' }
        : { kind: 'clip', clip: state.clipName, loop: state.loop, speed: state.speed };
  }
  const conditionOf = ({ mode, parameter, threshold }: HGRPWorldWeaponCondition): AnimCondition => {
    const type = typeOf.get(parameter);
    if (mode === 'If')
      return type === 'Trigger'
        ? { trigger: parameter }
        : { param: parameter, op: '==', value: true };
    if (mode === 'IfNot') return { param: parameter, op: '==', value: false };
    return { param: parameter, op: COMPARE[mode], value: threshold };
  };
  const transitions: AnimTransitionDef[] = animator.transitions
    .filter(
      (transition) =>
        transition.to in states && (transition.from === '*' || transition.from in states),
    )
    .map((transition) => ({
      from: transition.from,
      to: transition.to,
      when: transition.conditions.map(conditionOf),
      exitTime: transition.exitTime,
      duration: transition.duration,
      relative: !transition.fixedDuration,
      offset: transition.offset,
    }));
  return {
    name,
    params,
    root: { kind: 'stateMachine', entry: animator.entry, states, transitions },
  };
}

/** What the skills' timelines do to weapon `weaponIndex`, by skill, in seconds. */
function weaponTimelines(
  battle: HGRPBattle,
  skillIds: Iterable<string>,
  weaponIndex: number,
  parameterOf: (write: HGRPAnimatorParameterWrite) => SkillWeaponParameterWrite | undefined,
  // The MountPoint a ModifyWeaponMountPoint moves the weapon to (enum values per weapon state),
  // in the state the weapon is carried in; undefined when it leaves that state's alone
  mountOf: (idle: number | null, fight: number | null) => SkillEffectMount | undefined,
): Map<string, SkillWeaponTimeline> {
  const bySkill = new Map<string, SkillWeaponTimeline>();
  for (const skillId of skillIds) {
    const skill = battle.skills[skillId];
    if (!skill) continue;
    const seconds = (frame: number) => frame / skill.frameRate;
    const visibility: SkillWeaponTimeline['visibility'][number][] = [];
    const animations: SkillWeaponTimeline['animations'][number][] = [];
    const moves: SkillWeaponTimeline['mounts'][number][] = [];
    for (const action of skill.actions) {
      if (action.kind === 'weaponVisible') {
        const {
          weaponIndex: index,
          includeAllWeapons,
          visible,
        } = action.data as {
          weaponIndex: number;
          includeAllWeapons: boolean;
          visible: boolean;
        };
        if (includeAllWeapons || index === weaponIndex) {
          visibility.push({ start: seconds(action.start), visible });
        }
      } else if (action.kind === 'weaponAnimation' && action.weapon === weaponIndex) {
        const set = parameterOf(action.set);
        if (!set) continue;
        animations.push({
          start: seconds(action.start),
          end: seconds(action.end),
          set,
          onEnd: action.onEnd ? parameterOf(action.onEnd) : undefined,
          onInterrupt: action.onInterrupt ? parameterOf(action.onInterrupt) : undefined,
        });
      } else if (action.kind === 'weaponMount' && action.weapon === weaponIndex) {
        const mount = mountOf(action.idle, action.fight);
        if (mount) {
          moves.push({
            start: seconds(action.start),
            end: seconds(action.end),
            node: mount.node,
            local: Float32Array.from(mount.local),
          });
        }
      }
    }
    if (visibility.length > 0 || animations.length > 0 || moves.length > 0) {
      // Stable: actions of one frame keep their timeline order, the last one holding
      visibility.sort((a, b) => a.start - b.start);
      moves.sort((a, b) => a.start - b.start);
      bySkill.set(skillId, { visibility, animations, mounts: moves });
    }
  }
  return bySkill;
}

/**
 * Loads the world weapons of `character` that its skills `skillIds` or its idle / fight rule
 * show, resolved on its MountPoints. Never rejects: a weapon that fails is logged and left out.
 */
export async function loadHGRPWorldWeapons(
  character: HGRPStageCharacter,
  battle: HGRPBattle,
  mounts: HGRPMounts,
  skillIds: ReadonlySet<string>,
): Promise<HGRPWorldWeapon[]> {
  const urls = character.source.worldUrls;
  const indexUrl = urls['world/index.json'];
  if (!indexUrl) return [];
  let file: HGRPWorldWeaponFile;
  try {
    file = (await (await fetch(indexUrl)).json()) as HGRPWorldWeaponFile;
  } catch (error) {
    console.error(`[hgrp] ${character.label}: world/index.json failed to load`, error);
    return [];
  }
  if (file.schemaVersion !== 1) {
    console.warn(
      `[hgrp] ${character.label}: world/index.json schema ${file.schemaVersion}, expected 1 ` +
        `(re-run scripts/hgrp/convert.mjs); no world weapons`,
    );
    return [];
  }
  const enums = new HGRPEnums(battle);
  const loaded = await Promise.all(
    file.weapons.map(async (row): Promise<HGRPWorldWeapon | undefined> => {
      const label = `${character.label}/${row.name}`;
      const byHash = new Map((row.animator?.parameters ?? []).map((p) => [p.hash, p.name]));
      const parameterOf = (write: HGRPAnimatorParameterWrite) => {
        const param = byHash.get(write.hash);
        if (param === undefined) {
          console.warn(
            `[hgrp] ${label}: a skill writes Animator parameter ${write.hash}, not in its controller`,
          );
          return undefined;
        }
        return write.type === 'Trigger'
          ? ({ kind: 'trigger', param } as const)
          : ({ kind: 'set', param, value: write.value } as const);
      };
      // Where it shows outside a skill's say decides the weapon state it is carried in: the
      // fight state unless only the idle state shows it
      const idle = row.show.idle && !row.show.fight;
      const mountOf = (idleMount: number | null, fightMount: number | null) => {
        const value = idle ? idleMount : fightMount;
        if (value === null) return undefined;
        const moved = mounts.mount(enums.nameOf('MountPoint', value));
        if (typeof moved === 'string') {
          console.warn(`[hgrp] ${label}: a skill moves it to ${moved}`);
          return undefined;
        }
        return moved;
      };
      const bySkill = weaponTimelines(battle, skillIds, row.weaponIndex, parameterOf, mountOf);
      if (bySkill.size === 0 && !row.show.idle && !row.show.fight) return undefined;
      const target = idle ? row.mount.idle : row.mount.fight;
      if (!target) {
        console.warn(`[hgrp] ${label}: mounted on another weapon, which is not carried here`);
        return undefined;
      }
      const mount = target.fromRoot
        ? {
            node: mounts.root.node,
            local: mat4.multiply(new Float32Array(16), mounts.root.local, target.fromRoot),
          }
        : mounts.mount(target.mountPoint);
      if (typeof mount === 'string') {
        console.warn(`[hgrp] ${label}: ${mount}`);
        return undefined;
      }
      const modelUrl = urls[`world/${row.model}`];
      const presetUrl = urls[`world/${row.preset}`];
      if (!modelUrl || !presetUrl) {
        console.warn(`[hgrp] ${label}: model or preset not in the asset set`);
        return undefined;
      }
      const assetId = `${character.assetId}/world/${row.name}`;
      let program: AnimProgram | undefined;
      try {
        program = row.animator
          ? compileAnimGraph(animatorGraph(row.name, row.animator))
          : undefined;
        const preset = (await (await fetch(presetUrl)).json()) as HGRPPreset;
        await AssetLoader.loadHGRPCharacter({
          url: modelUrl,
          assetId,
          preset,
          textureUrls: character.source.textureUrls,
          flags: { maxPotential: character.maxPotential },
        });
        const clips = (row.animator?.states ?? []).flatMap((state) => {
          const url = state.clip && urls[`world/${state.clip}`];
          return url && state.clipName ? [{ name: state.clipName, url }] : [];
        });
        await AssetLoader.loadGLTFClips(assetId, clips);
      } catch (error) {
        console.error(`[hgrp] ${label} failed to load`, error);
        return undefined;
      }
      return {
        name: row.name,
        assetId,
        mount,
        program,
        bySkill,
        shown: row.show,
      };
    }),
  );
  return loaded.filter((weapon): weapon is HGRPWorldWeapon => weapon !== undefined);
}

// The entities each character's world weapons stand as, and their world, by character asset id
const spawned = new Map<string, { world: World; entities: Entity[] }>();

/**
 * Carries `character`'s world weapons as entities on its MountPoints, driven by its casts;
 * those of an earlier call go first. Their GPU resources are built at once, hidden, so the
 * first cast that shows one does not stall.
 */
export function attachHGRPWorldWeapons(
  world: World,
  character: HGRPStageCharacter,
  weapons: readonly HGRPWorldWeapon[],
): void {
  const host = character.entity;
  if (!host) return;
  removeHGRPWorldWeapons(character);
  const entities = weapons.map((weapon) => {
    const entity = world.createEntity('object');
    entity.setLabel(`${character.label}/${weapon.name}`);
    entity.addComponent(
      world.createComponent(Mesh3DComponent, {
        descriptor: { type: 'gltf', primitiveType: 'triangle-list', assetId: weapon.assetId },
      }),
    );
    entity.addComponent(
      world.createComponent(Transform3DComponent, {
        position: [0, 0, 0],
        rotation: [0, 0, 0],
        scale: [1, 1, 1],
      }),
    );
    entity.addComponent(
      world.createComponent(SocketComponent, {
        host: host.id,
        node: weapon.mount.node,
        local: weapon.mount.local,
      }),
    );
    entity.addComponent(world.createComponent(SkeletonComponent, {}));
    entity.addComponent(
      world.createComponent(AnimGraphComponent, {
        graph: weapon.program && new AnimGraphInstance(weapon.program),
      }),
    );
    entity.addComponent(world.createComponent(VisibilityParentComponent, { parent: host.id }));
    entity.addComponent(
      world.createComponent(SkillWeaponComponent, {
        host: host.id,
        mount: { node: weapon.mount.node, local: Float32Array.from(weapon.mount.local) },
        bySkill: weapon.bySkill,
        shown: weapon.shown,
        fightClip: FIGHT_CLIP,
      }),
    );
    entity.addComponent(world.createComponent(WebGPU3DRenderComponent, { visible: false }));
    world.addEntity(entity);
    return entity;
  });
  spawned.set(character.assetId, { world, entities });
  if (entities.length > 0) {
    WebGPURenderSystem.getInstance()
      .preload({ entities, models: [], particles: [] })
      .catch((error: unknown) => {
        console.error(`[hgrp] ${character.label}: world weapons failed to preload`, error);
      });
  }
}

/** Takes `character`'s world weapons off the stage. */
export function removeHGRPWorldWeapons(character: HGRPStageCharacter): void {
  const held = spawned.get(character.assetId);
  if (!held) return;
  for (const entity of held.entities) held.world.removeEntity(entity);
  spawned.delete(character.assetId);
}
