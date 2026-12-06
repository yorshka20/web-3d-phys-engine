import { SkillCastComponent } from '@ecs/components/combat/SkillCastComponent';
import { type StateSkill, StateSkillsComponent } from '@ecs/components/combat/StateSkillsComponent';
import { SkillSpawnsComponent } from '@ecs/components/combat/SkillSpawnsComponent';
import { SkillCameraComponent } from '@ecs/components/rendering/camera/SkillCameraComponent';
import {
  type LoadedSkillEffect,
  type SkillEffectAction,
  SkillEffectsComponent,
} from '@ecs/components/rendering/SkillEffectsComponent';
import {
  UltimateShowComponent,
  type UltimateShowWindow,
} from '@ecs/components/rendering/UltimateShowComponent';
import type { World } from '@ecs/core/ecs/World';
import { effectRenderPreload } from '@ecs/systems/rendering/particles/ParticleEffectSimulation';
import { WebGPURenderSystem } from '@ecs/systems/rendering/WebGPURenderSystem';
import { ACTION_STATES } from '@animation/locomotion/graph';
import type { GLTFModel } from '@renderer/assets/GltfModel';
import type { HGRPBattle } from '@hgrp/formats/battle';
import { type HGRPStageCharacter, hgrpAssets } from './characters';
import { hgrpCombatCasts } from '@hgrp/readers/combat';
import { hgrpBattleOf } from './gameplayData';
import { type HGRPSkillCameras, loadHGRPSkillCameras } from '@hgrp/readers/skillCamera';
import { characterMounts, EffectActionReader, SELF_SOURCES } from '@hgrp/readers/effectActions';
import { type HGRPSkillSpawns, resolveHGRPSkillSpawns } from '@hgrp/readers/skillSpawns';
import { loadHGRPEffect } from './vfx';
import {
  attachHGRPWorldWeapons,
  type HGRPWorldWeapon,
  loadHGRPWorldWeapons,
  removeHGRPWorldWeapons,
} from './worldWeapons';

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
// Actions nested in branch actions are in the cooked timeline only where the branch is decided
// by which character casts (CheckMainCharacterCondition). What the skills spawn — ability
// entities, projectiles — is read by @hgrp/readers/skillSpawns.ts and shares the loaded effects.

/** A character's skill effects, resolved on its model and loaded. */
export interface HGRPSkillVfx {
  byState: Record<string, StateSkill>;
  bySkill: Map<string, SkillEffectAction[]>;
  spawns: HGRPSkillSpawns;
  // Every effect the skills and what they spawn play, by name
  effects: Map<string, LoadedSkillEffect>;
  // The views the skills take over (@hgrp/readers/skillCamera.ts)
  cameras: HGRPSkillCameras;
  // The world model's own weapons the skills show and animate (worldWeapons.ts)
  worldWeapons: HGRPWorldWeapon[];
  // Where on each skill's timeline only the caster is seen (UltimateShowAction), in seconds
  ultimateShows: Map<string, UltimateShowWindow[]>;
}

/**
 * The skill each action state of the control mode's graph casts: the attack and skill states
 * as hgrpCombat builds them, a dodge or a dash the dodge skill.
 */
function skillsByState(battle: HGRPBattle): Record<string, StateSkill> {
  const byState = hgrpCombatCasts(battle);
  const dodge = battle.bundle.dodgeSkillId;
  if (typeof dodge === 'string' && dodge) {
    const dodges = [
      ACTION_STATES.dodgeBack,
      ACTION_STATES.dodgeForward,
      ACTION_STATES.dash('l'),
      ACTION_STATES.dash('r'),
    ];
    for (const state of dodges) byState[state] = { skill: dodge, cast: state, offset: 0 };
  }
  return byState;
}

/**
 * Loads the effects of the skills `character`'s actions cast, resolved on `model`. Never
 * rejects: without battle data or a model there are none, an effect that fails to load is
 * logged and left out. `progress` hears how many effects there are and each one that settles.
 */
export async function loadHGRPSkillVfx(
  character: HGRPStageCharacter,
  model: GLTFModel | undefined,
  progress?: { add(count: number): void; done(): void },
): Promise<HGRPSkillVfx | undefined> {
  let battle: HGRPBattle | undefined;
  try {
    battle = await hgrpBattleOf(character);
  } catch (error) {
    console.error(`[hgrp] ${character.label}: battle.json failed to load`, error);
    return undefined;
  }
  if (!battle || !model) return undefined;
  const mounts = characterMounts(battle, model);
  if (!mounts) {
    console.warn(`[hgrp] ${character.label}: battle.json has no mount points; no skill effects`);
    return undefined;
  }
  const reader = new EffectActionReader(battle, mounts, SELF_SOURCES.character);
  const byState = skillsByState(battle);
  const skillIds = new Set(Object.values(byState).map((entry) => entry.skill));
  const bySkill = new Map<string, SkillEffectAction[]>();
  const ultimateShows = new Map<string, UltimateShowWindow[]>();
  for (const skillId of skillIds) {
    const skill = battle.skills[skillId];
    if (!skill) continue;
    const { frameRate } = skill;
    const shows = skill.actions.flatMap((action) =>
      action.kind === 'ultimateShow'
        ? [{ start: action.start / frameRate, end: action.end / frameRate }]
        : [],
    );
    if (shows.length) ultimateShows.set(skillId, shows);
    bySkill.set(
      skillId,
      skill.actions.flatMap((action) => {
        const read = action.kind === 'effect' ? reader.read(action, frameRate) : undefined;
        return read ? [read] : [];
      }),
    );
  }
  const effects = new Map<string, LoadedSkillEffect>();
  const resolved = resolveHGRPSkillSpawns(battle, skillIds, mounts, effects);
  const { spawns } = resolved;
  const names = new Set(
    [...bySkill.values(), ...spawns.library.effects.values()].flatMap((actions) =>
      actions.map((a) => a.effect),
    ),
  );
  progress?.add(names.size);
  const cameras = loadHGRPSkillCameras(
    hgrpAssets(),
    character.label,
    battle,
    skillIds,
    mounts.root,
  );
  const worldWeapons = loadHGRPWorldWeapons(character, battle, mounts, skillIds);
  await Promise.all(
    [...names].map((name) =>
      loadHGRPEffect(name)
        .then(({ effect, resources }) => void effects.set(name, { effect, resources }))
        .catch((error: unknown) => {
          console.error(`[hgrp] ${character.label}: skill effect ${name} failed to load`, error);
        })
        .finally(() => progress?.done()),
    ),
  );
  for (const [what, skips] of [
    ['skill effect actions', reader.skips],
    ['skill spawns', resolved.skips],
  ] as const) {
    if (skips.counts.size > 0) {
      console.log(
        `[hgrp] ${character.label}: ${what} left out —`,
        Object.fromEntries(skips.counts),
      );
    }
  }
  return {
    byState,
    bySkill,
    spawns,
    effects,
    cameras: await cameras,
    worldWeapons: await worldWeapons,
    ultimateShows,
  };
}

/**
 * Builds the GPU resources of every skill effect (WebGPURenderSystem.preload) before the first
 * cast shows one: an effect drawn first on the frame its skill spawns it stalls the frames that
 * compile its pipelines.
 */
export function preloadHGRPSkillVfx(skills: HGRPSkillVfx): Promise<void> {
  const drawn = [...skills.effects.values()].map(({ effect, resources }) =>
    effectRenderPreload(effect, resources),
  );
  return WebGPURenderSystem.getInstance().preload({
    entities: [],
    models: drawn.flatMap(({ models }) => models),
    particles: drawn.flatMap(({ particles }) => particles),
  });
}

/**
 * Gives `character`'s entity its skill effects, cast from its control-mode graph's action
 * states. Effects and entities it spawned under an earlier control stay with it.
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
  const { bySkill, library, aims } = skills.spawns;
  const spawning = entity.tryGetComponent(SkillSpawnsComponent);
  if (spawning) {
    spawning.bySkill = bySkill;
    spawning.library = library;
    spawning.aims = aims;
  } else {
    entity.addComponent(world.createComponent(SkillSpawnsComponent, { bySkill, library, aims }));
  }
  const cameraProps = { bySkill: skills.cameras.bySkill, mount: skills.cameras.mount };
  const cameras = entity.tryGetComponent(SkillCameraComponent);
  if (cameras) {
    cameras.bySkill = cameraProps.bySkill;
    cameras.mount = cameraProps.mount;
  } else {
    entity.addComponent(world.createComponent(SkillCameraComponent, cameraProps));
  }
  const shows = entity.tryGetComponent(UltimateShowComponent);
  if (shows) shows.bySkill = skills.ultimateShows;
  else {
    entity.addComponent(
      world.createComponent(UltimateShowComponent, { bySkill: skills.ultimateShows }),
    );
  }
  entity.addComponent(world.createComponent(StateSkillsComponent, { byState: skills.byState }));
  attachHGRPWorldWeapons(world, character, skills.worldWeapons);
}

/** Stops casting from `character`'s graph: a cast going on ends there. */
export function detachHGRPSkillVfx(world: World, character: HGRPStageCharacter): void {
  removeHGRPWorldWeapons(world, character);
  const entity = character.entity;
  if (!entity?.tryGetComponent(StateSkillsComponent)) return;
  entity.removeComponent(StateSkillsComponent.componentName);
  entity.tryGetComponent(SkillCastComponent)?.end();
}
