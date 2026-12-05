import { SkeletonComponent } from '@ecs/components/rendering/SkeletonComponent';
import { ActiveCameraTag } from '@ecs/components/rendering/camera/ActiveCameraTag';
import { CameraControlComponent } from '@ecs/components/rendering/camera/CameraControlComponent';
import type { OrbitView } from '@ecs/components/rendering/camera/CameraControlTypes';
import type { Entity } from '@ecs/core/ecs/Entity';
import type { World } from '@ecs/core/ecs/World';
import {
  type ControlledCharacterOptions,
  type ControlledPlayback,
  leadSquad,
  releaseCharacterControl,
  takeCharacterControl,
} from '@ecs/entities/controlledCharacter';
import { CameraModeManager } from '@ecs/systems/rendering/CameraModeManager';
import type { AnimationClip } from '@animation/clip/types';
import type { GLTFModel } from '@renderer/assets/GltfModel';
import { assetRegistry } from '@renderer/webGPU/core/AssetRegistry';
import { cameraViews } from '../../ui/camera/views';
import {
  applyHGRPPlacement,
  ensureHGRPClip,
  hasHGRPAvatar,
  type HGRPStageCharacter,
  hgrpStage,
} from './characters';
import {
  hgrpActionClips,
  hgrpLocomotionSet,
  LOCOMOTION_CLIPS,
  LOCOMOTION_STAND,
} from './locomotionSet';
import type { HGRPMontageClip } from './battleData';
import { type HGRPCombat, hgrpCombat } from './combat';
import { hgrpBattleOf, hgrpGameplaySettings } from './gameplayData';
import { hgrpMovementTuning } from './movement';
import {
  attachHGRPSkillVfx,
  detachHGRPSkillVfx,
  loadHGRPSkillVfx,
  preloadHGRPSkillVfx,
} from './skillVfx';
import { hgrpFollowSpeeds, hgrpSquadSetting } from './squad';

// Control mode: one character on the stage walks, runs and sprints under the player's keys,
// with a third-person camera on it (design pose-graph §7). The locomotion is a body type's
// shared set (`_common/<bodyType>`): its in-place gait cycles, blended by ground speed at the
// gaits' speeds and kept in step by their phase curve, entered through a start
// toward the asked direction and left through a stop on the foot the cycle stands on; Space
// jumps off the foot the cycle stands on and lands back into the cycle or the stand. A tap of
// a direction key from a stand turns on the spot toward it. The other characters on the stage
// follow it as its squad, each with its own locomotion set. A character's body type and the
// way it moves come from its battle data and the game's MovementSetting (movement.ts); its
// attack combo and skill, from its skill data (combat.ts).

// The export's head joint: the camera looks at its standing height
const HEAD_JOINT = 'Bip001_Head';
const BODY_TYPE_FOLDER = /^_common\/([^/]+)\//;

interface ControlSession {
  character: HGRPStageCharacter;
  bodyType: string;
  // What the character played before, given back on exit
  playback: ControlledPlayback;
  // The other characters following it, and what each played before
  followers: { character: HGRPStageCharacter; playback: ControlledPlayback }[];
  // The orbit view the camera returns to; a locked orbit keeps following its subject
  orbit: OrbitView | undefined;
  locked: boolean;
}

let session: ControlSession | undefined;
// The body type each character was last put under control with, by asset id
const chosenBodyTypes = new Map<string, string>();
const listeners = new Set<() => void>();

export function onHGRPControlChange(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function emit(): void {
  for (const listener of listeners) listener();
}

/** The character under control and the locomotion set it moves with; undefined outside control mode. */
export function hgrpControlled(): { character: HGRPStageCharacter; bodyType: string } | undefined {
  return session && { character: session.character, bodyType: session.bodyType };
}

/** Whether the character's body type must be chosen: it has no battle data to say. */
export function hgrpNeedsBodyType(character: HGRPStageCharacter): boolean {
  return character.source.battleUrl === undefined;
}

/** The body types whose locomotion set is in the character's clip pool. */
export function hgrpBodyTypes(character: HGRPStageCharacter): string[] {
  const types = new Set<string>();
  for (const clip of character.source.clips) {
    const bodyType = BODY_TYPE_FOLDER.exec(clip.name)?.[1];
    if (bodyType && commonClipName(bodyType, LOCOMOTION_STAND) === clip.name) types.add(bodyType);
  }
  return [...types].sort();
}

/** Whether the character can be controlled: it moves with humanoid clips, so needs an Avatar. */
export function canControlHGRPCharacter(character: HGRPStageCharacter): boolean {
  return Boolean(character.entity) && hasHGRPAvatar(character);
}

function commonClipName(bodyType: string, suffix: string): string {
  return `_common/${bodyType}/A_actor_${bodyType}_${suffix}`;
}

// A montage's clip by its name in the character's pool: its own clips go by their bare name
function poolClipName(character: HGRPStageCharacter, clip: HGRPMontageClip): string {
  const names = new Set(character.source.clips.map((source) => source.name));
  const qualified = `${clip.folder}/${clip.clip}`;
  if (clip.folder && names.has(qualified)) return qualified;
  if (character.source.clips.some((source) => source.own && source.name === clip.clip)) {
    return clip.clip;
  }
  throw new Error(`[hgrp] ${character.label}: no clip ${qualified} in the pool`);
}

function activeCamera(world: World): Entity | undefined {
  return world.getEntitiesWithComponents([ActiveCameraTag, CameraControlComponent])[0];
}

function modelOf(character: HGRPStageCharacter): GLTFModel | undefined {
  return assetRegistry.getAssetDescriptor<'gltf'>(character.assetId)?.rawData as
    | GLTFModel
    | undefined;
}

/**
 * What takeCharacterControl needs to move `character` with `bodyType`'s locomotion, its clips
 * loaded. As the squad's leader, its attack combo, skill and ultimate too: from its skill data, or for a
 * character without, its own clips by name; following `follow`, the pace it keeps up at.
 */
async function controlOptions(
  character: HGRPStageCharacter,
  bodyType: string,
  { follow }: { follow?: Entity },
): Promise<ControlledCharacterOptions> {
  const [settings, battle] = await Promise.all([hgrpGameplaySettings(), hgrpBattleOf(character)]);
  const actions = !follow;
  const model = modelOf(character);
  const rig = model?.humanoid?.rig;
  if (!character.entity || !model || !rig) {
    throw new Error(`[hgrp] ${character.label} has no Avatar to move its body with`);
  }
  const pool = new Set(character.source.clips.map((clip) => clip.name));
  const named = (suffix: string) => commonClipName(bodyType, suffix);
  const wanted = LOCOMOTION_CLIPS.filter((suffix) => pool.has(named(suffix)));
  const loaded = new Map<string, AnimationClip>();
  await Promise.all(
    wanted.map(async (suffix) => {
      const index = await ensureHGRPClip(character, named(suffix));
      loaded.set(suffix, model.animations![index]);
    }),
  );
  const byName = new Map([...loaded].map(([suffix, clip]) => [named(suffix), clip]));
  const combat: Partial<HGRPCombat> = !actions
    ? {}
    : battle
      ? hgrpCombat(battle, (clip) => poolClipName(character, clip))
      : hgrpActionClips(character.source.clips.filter((clip) => clip.own).map((clip) => clip.name));
  const { combo = [], skill, ultimate, timing, holds } = combat;
  const clips = new Set(
    [...combo.flat(), ...(skill ?? []), ...(ultimate ?? [])].map((part) => part.clip),
  );
  await Promise.all(
    [...clips].map(async (name) => {
      // The index is into the clip list as it stands once the clip is attached: an attach
      // replaces the list
      const index = await ensureHGRPClip(character, name);
      byName.set(name, model.animations![index]);
    }),
  );
  const locomotion = hgrpLocomotionSet(bodyType, (suffix) => loaded.get(suffix), named);
  return {
    name: `locomotion ${bodyType}`,
    set: { ...locomotion, actions: { ...locomotion.actions, combo, skill, ultimate } },
    combo: timing,
    holds,
    clip: (name) => {
      const clip = byName.get(name);
      if (!clip) throw new Error(`[hgrp] ${character.label}: ${name} did not load`);
      return clip;
    },
    pivot: character.anchor,
    movement: hgrpMovementTuning(settings.movement, battle, { follower: !!follow }),
    ...(follow
      ? { follow: { leader: follow, speeds: hgrpFollowSpeeds(settings.aiFollow, battle) } }
      : {}),
  };
}

/**
 * The body type whose locomotion set `character` moves with: its own (battle.json's body type
 * clip set); for a character without battle data the one `asked`, else the one last chosen
 * for it, else `fallback`.
 */
async function bodyTypeOf(
  character: HGRPStageCharacter,
  asked?: string,
  fallback?: string,
): Promise<string> {
  const own = (await hgrpBattleOf(character))?.bodyType.clipSet;
  const chosen = chosenBodyTypes.get(character.assetId);
  const available = hgrpBodyTypes(character);
  const bodyType =
    own ?? asked ?? (chosen && available.includes(chosen) ? chosen : undefined) ?? fallback;
  if (!bodyType)
    throw new Error(`[hgrp] ${character.label} has no battle data: choose a body type`);
  if (!available.includes(bodyType)) {
    throw new Error(`[hgrp] ${character.label}: no ${bodyType} locomotion set in the clip pool`);
  }
  return bodyType;
}

/**
 * Puts `character` under the player's control, moving with its body type's locomotion
 * (`bodyType` for a character without battle data), and the other characters on the stage
 * that can move into its squad, following it: their gait cycles load first, the characters
 * keep what they play until they are there. Another character under control is let go first.
 * A follower that fails to load stays on the stage.
 */
export async function enterHGRPControl(
  world: World,
  character: HGRPStageCharacter,
  asked?: string,
): Promise<void> {
  const bodyType = await bodyTypeOf(character, asked);
  const candidates = hgrpStage.characters.filter(
    (other) => other !== character && other.visible && canControlHGRPCharacter(other),
  );
  const entity = character.entity;
  if (!entity) throw new Error(`[hgrp] ${character.label} is not loaded`);
  // Compiled before control starts, so the first cast of each effect does not stall
  const skillVfx = loadHGRPSkillVfx(character, modelOf(character)).then(async (skills) => {
    if (skills) await preloadHGRPSkillVfx(skills);
    return skills;
  });
  const [options, ...settled] = await Promise.allSettled([
    controlOptions(character, bodyType, {}),
    ...candidates.map(async (other) =>
      controlOptions(other, await bodyTypeOf(other, undefined, bodyType), { follow: entity }),
    ),
  ]);
  if (options.status === 'rejected') throw options.reason;
  const squad = hgrpSquadSetting(await hgrpGameplaySettings());
  const model = modelOf(character)!;
  const lookAt: [number, number, number] = [
    character.anchor[0],
    headHeight(character, model),
    character.anchor[2],
  ];

  const skills = await skillVfx;
  if (session) exitHGRPControl(world);

  const camera = activeCamera(world);
  const orbit = camera?.tryGetComponent(CameraControlComponent)?.getOrbitGoal();
  const locked = cameraViews().isLocked();
  const playback = takeCharacterControl(world, entity, options.value);
  attachHGRPSkillVfx(world, character, skills);
  chosenBodyTypes.set(character.assetId, bodyType);
  leadSquad(world, entity, squad, hgrpStage.globalScale * character.scale);
  const followers: ControlSession['followers'] = [];
  settled.forEach((result, index) => {
    const follower = candidates[index];
    if (result.status === 'rejected') {
      console.error(`[hgrp] ${follower.label} cannot follow:`, result.reason);
      return;
    }
    // takeCharacterControl leaves the entity as it was when it throws: the squad goes on
    // without this one, and the leader stays under control
    try {
      const playback = takeCharacterControl(world, follower.entity!, result.value);
      followers.push({ character: follower, playback });
    } catch (error) {
      console.error(`[hgrp] ${follower.label} cannot follow:`, error);
    }
  });
  session = { character, bodyType, playback, followers, orbit, locked };

  if (camera) {
    const view = session.orbit;
    CameraModeManager.switchToFollowMode(
      camera,
      { target: entity.id, offset: lookAt, lockPointer: true },
      { yaw: view?.azimuth ?? 0, pitch: view?.elevation ?? 0.2 },
    );
  }
  emit();
}

/**
 * Takes `character` out of control mode: the character under control ends it, a follower
 * leaves the squad and goes back to its row slot and what it played.
 */
export function releaseHGRPCharacter(world: World, character: HGRPStageCharacter): void {
  if (!session) return;
  if (session.character === character) {
    exitHGRPControl(world);
    return;
  }
  const index = session.followers.findIndex((follower) => follower.character === character);
  if (index < 0) return;
  const [follower] = session.followers.splice(index, 1);
  giveBack(follower.character, follower.playback);
  emit();
}

function giveBack(character: HGRPStageCharacter, playback: ControlledPlayback): void {
  detachHGRPSkillVfx(character);
  if (character.entity) releaseCharacterControl(character.entity, playback);
  applyHGRPPlacement(character);
}

/** Gives the characters back to the stage: their row slots, what they played and the orbit camera. */
export function exitHGRPControl(world: World): void {
  if (!session) return;
  const { character, playback, followers, orbit, locked } = session;
  session = undefined;
  giveBack(character, playback);
  for (const follower of followers) giveBack(follower.character, follower.playback);

  const camera = activeCamera(world);
  if (camera) {
    CameraModeManager.switchToOrbitMode(camera);
    if (orbit) {
      const { target, ...angles } = orbit;
      cameraViews().setPose(locked ? angles : { ...angles, target }, { animate: false });
    }
  }
  emit();
}

// Height of the head joint in the character's model space, as it stands now
function headHeight(character: HGRPStageCharacter, model: GLTFModel): number {
  const index = model.nodes?.findIndex((node) => node.name === HEAD_JOINT) ?? -1;
  const worlds = character.entity?.tryGetComponent(SkeletonComponent)?.worldMatrices;
  if (index < 0 || !worlds) {
    throw new Error(`[hgrp] ${character.label} has no posed ${HEAD_JOINT}`);
  }
  return worlds[index * 16 + 13];
}
