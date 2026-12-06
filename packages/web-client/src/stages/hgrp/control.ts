import { Transform3DComponent } from '@ecs/components/physics/Transform3DComponent';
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
  switchSquadLeader,
  takeCharacterControl,
} from '@ecs/entities/controlledCharacter';
import { CameraModeManager } from '@ecs/systems/rendering/CameraModeManager';
import type { AnimationClip } from '@animation/clip/types';
import type { GLTFModel } from '@renderer/assets/GltfModel';
import { assetRegistry } from '@renderer/webGPU/core/AssetRegistry';
import { cameraViews } from '../../ui/camera/views';
import type { Text } from '../../ui/i18n/text';
import {
  applyHGRPPlacement,
  ensureHGRPClip,
  hasHGRPAvatar,
  hgrpCharacterName,
  type HGRPStageCharacter,
  hgrpStage,
} from './characters';
import {
  hgrpActionClips,
  hgrpLocomotionSet,
  hgrpPersonalityClips,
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
// a direction key from a stand turns on the spot toward it. Up to three other characters on
// the stage make up its squad and follow it, each with its own locomotion set; the player can
// hand control to any of them, and the one let go follows in turn. A character's body type and the
// way it moves come from its battle data and the game's MovementSetting (movement.ts); its
// attack combo and skill, from its skill data (combat.ts).

// The export's head joint: the camera looks at its standing height
const HEAD_JOINT = 'Bip001_Head';
const BODY_TYPE_FOLDER = /^_common\/([^/]+)\//;
// The game's squad: the character under control and up to three following it
export const HGRP_SQUAD_SIZE = 4;

interface SquadMember {
  character: HGRPStageCharacter;
  bodyType: string;
  // What the character played before, given back on exit
  playback: ControlledPlayback;
  // The point of the character the camera looks at while it is under control, model space
  lookAt: [number, number, number];
}

interface ControlSession {
  // In stage order: the order the squad is shown and numbered in
  members: SquadMember[];
  // The member under control
  leader: number;
  // The orbit view the camera returns to; a locked orbit keeps following its subject
  orbit: OrbitView | undefined;
  locked: boolean;
  // While time is stopped the camera can leave its subject for the orbit camera; the follow
  // view it left, to return to
  freeCamera: { yaw: number; pitch: number; distance: number } | undefined;
}

/** How far entering control mode has got with one squad member's clips and skill effects. */
export interface HGRPControlLoad {
  name: Text;
  clips: { done: number; total: number };
  effects: { done: number; total: number };
  // The effects are loaded and their pipelines compiling, which reports no progress of its own
  compiling: boolean;
  ready: boolean;
}

// Counts the pieces of one load as they are asked for and as they arrive
interface LoadCount {
  add(count: number): void;
  done(): void;
}

let session: ControlSession | undefined;
// What entering control mode waits for, member by member; undefined while it waits for nothing
let loading: readonly HGRPControlLoad[] | undefined;
const loadingListeners = new Set<() => void>();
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

/** What entering control mode is loading, per squad member; undefined when it loads nothing. */
export function hgrpControlLoading(): readonly HGRPControlLoad[] | undefined {
  return loading;
}

export function onHGRPControlLoading(listener: () => void): () => void {
  loadingListeners.add(listener);
  return () => loadingListeners.delete(listener);
}

// The squad's load records, published as a fresh snapshot on every change
function trackLoading(members: readonly HGRPStageCharacter[]) {
  const records: HGRPControlLoad[] = members.map((member) => ({
    name: hgrpCharacterName(member),
    clips: { done: 0, total: 0 },
    effects: { done: 0, total: 0 },
    compiling: false,
    ready: false,
  }));
  const publish = () => {
    loading = records.map((record) => ({
      ...record,
      clips: { ...record.clips },
      effects: { ...record.effects },
    }));
    for (const listener of loadingListeners) listener();
  };
  const count = (part: { done: number; total: number }): LoadCount => ({
    add: (n) => {
      part.total += n;
      publish();
    },
    done: () => {
      part.done += 1;
      publish();
    },
  });
  publish();
  return {
    clips: (index: number) => count(records[index].clips),
    effects: (index: number) => count(records[index].effects),
    set: (index: number, state: Partial<Pick<HGRPControlLoad, 'compiling' | 'ready'>>) => {
      Object.assign(records[index], state);
      publish();
    },
    end: () => {
      loading = undefined;
      for (const listener of loadingListeners) listener();
    },
  };
}

/** The character under control and the locomotion set it moves with; undefined outside control mode. */
export function hgrpControlled(): { character: HGRPStageCharacter; bodyType: string } | undefined {
  const leader = session?.members[session.leader];
  return leader && { character: leader.character, bodyType: leader.bodyType };
}

/** The squad in control mode, in stage order, and which of them is under control. */
export function hgrpSquad():
  | { members: readonly HGRPStageCharacter[]; leader: number }
  | undefined {
  return (
    session && {
      members: session.members.map((member) => member.character),
      leader: session.leader,
    }
  );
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
 * What takeCharacterControl needs to move `character` with `bodyType`'s locomotion as a squad
 * member, its clips loaded: its attack combo and skills from its skill data, or for a
 * character without, its own clips by name, so it can lead; and the pace it keeps up at, so
 * it can follow. With `leader` it starts following that leader.
 */
async function controlOptions(
  character: HGRPStageCharacter,
  bodyType: string,
  leader: Entity | undefined,
  progress: LoadCount,
): Promise<ControlledCharacterOptions> {
  const [settings, battle] = await Promise.all([hgrpGameplaySettings(), hgrpBattleOf(character)]);
  const model = modelOf(character);
  const rig = model?.humanoid?.rig;
  if (!character.entity || !model || !rig) {
    throw new Error(`[hgrp] ${character.label} has no Avatar to move its body with`);
  }
  const pool = new Set(character.source.clips.map((clip) => clip.name));
  const named = (suffix: string) => commonClipName(bodyType, suffix);
  const wanted = LOCOMOTION_CLIPS.filter((suffix) => pool.has(named(suffix)));
  const loaded = new Map<string, AnimationClip>();
  progress.add(wanted.length);
  await Promise.all(
    wanted.map(async (suffix) => {
      const index = await ensureHGRPClip(character, named(suffix));
      progress.done();
      loaded.set(suffix, model.animations![index]);
    }),
  );
  const byName = new Map([...loaded].map(([suffix, clip]) => [named(suffix), clip]));
  const combat: Partial<HGRPCombat> = battle
    ? hgrpCombat(battle, (clip) => poolClipName(character, clip))
    : hgrpActionClips(character.source.clips.filter((clip) => clip.own).map((clip) => clip.name));
  const { combo = [], skill, ultimate, comboSkill, timing, holds } = combat;
  const personality = hgrpPersonalityClips(
    character.source.clips.filter((clip) => clip.own).map((clip) => clip.name),
  );
  const clips = new Set([
    ...[...combo.flat(), ...(skill ?? []), ...(ultimate ?? []), ...(comboSkill ?? [])].map(
      (part) => part.clip,
    ),
    ...Object.values(personality),
  ]);
  progress.add(clips.size);
  await Promise.all(
    [...clips].map(async (name) => {
      // The index is into the clip list as it stands once the clip is attached: an attach
      // replaces the list
      const index = await ensureHGRPClip(character, name);
      progress.done();
      byName.set(name, model.animations![index]);
    }),
  );
  const locomotion = hgrpLocomotionSet(bodyType, (suffix) => loaded.get(suffix), named);
  return {
    name: `locomotion ${bodyType}`,
    set: {
      ...locomotion,
      personality,
      actions: { ...locomotion.actions, combo, skill, ultimate, comboSkill },
    },
    combo: timing,
    holds,
    clip: (name) => {
      const clip = byName.get(name);
      if (!clip) throw new Error(`[hgrp] ${character.label}: ${name} did not load`);
      return clip;
    },
    pivot: character.anchor,
    movement: hgrpMovementTuning(settings.movement, battle, { follower: false }),
    squad: {
      follow: hgrpMovementTuning(settings.movement, battle, { follower: true }),
      speeds: hgrpFollowSpeeds(settings.aiFollow, battle),
      leader,
    },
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
 * (`bodyType` for a character without battle data), and up to three other characters on the
 * stage that can move into its squad, following it: their clips and skill effects load first,
 * the characters keep what they play until they are there. Another character under control is
 * let go first. A follower that fails to load stays on the stage.
 */
export async function enterHGRPControl(
  world: World,
  character: HGRPStageCharacter,
  asked?: string,
): Promise<void> {
  const bodyType = await bodyTypeOf(character, asked);
  const entity = character.entity;
  if (!entity) throw new Error(`[hgrp] ${character.label} is not loaded`);
  const others = hgrpStage.characters
    .filter((other) => other !== character && other.visible && canControlHGRPCharacter(other))
    .slice(0, HGRP_SQUAD_SIZE - 1);
  const team = hgrpStage.characters.filter(
    (member) => member === character || others.includes(member),
  );
  const tracker = trackLoading(team);
  const prepared = await Promise.allSettled(
    team.map(async (member, index) => {
      const leads = member === character;
      const memberBodyType = leads ? bodyType : await bodyTypeOf(member, undefined, bodyType);
      const [options, skills] = await Promise.all([
        controlOptions(member, memberBodyType, leads ? undefined : entity, tracker.clips(index)),
        // Compiled before control starts, so the first cast of each effect does not stall
        loadHGRPSkillVfx(member, modelOf(member), tracker.effects(index)).then(async (loaded) => {
          tracker.set(index, { compiling: true });
          if (loaded) await preloadHGRPSkillVfx(loaded);
          return loaded;
        }),
      ]);
      const lookAt: [number, number, number] = [
        member.anchor[0],
        headHeight(member, modelOf(member)!),
        member.anchor[2],
      ];
      tracker.set(index, { compiling: false, ready: true });
      return { member, bodyType: memberBodyType, options, skills, lookAt };
    }),
  ).finally(tracker.end);
  const leading = prepared[team.indexOf(character)];
  if (leading.status === 'rejected') throw leading.reason;
  const squad = hgrpSquadSetting(await hgrpGameplaySettings());

  if (session) exitHGRPControl(world);

  const camera = activeCamera(world);
  const orbit = camera?.tryGetComponent(CameraControlComponent)?.getOrbitGoal();
  const locked = cameraViews().isLocked();
  const members: SquadMember[] = [];
  const join = ({ member, bodyType, options, skills, lookAt }: typeof leading.value) => {
    const playback = takeCharacterControl(world, member.entity!, options);
    attachHGRPSkillVfx(world, member, skills);
    chosenBodyTypes.set(member.assetId, bodyType);
    members.push({ character: member, bodyType, playback, lookAt });
  };
  // The leader first: the followers name it
  join(leading.value);
  leadSquad(world, entity, squad, squadUnit(character));
  prepared.forEach((result, index) => {
    const member = team[index];
    if (member === character) return;
    if (result.status === 'rejected') {
      console.error(`[hgrp] ${member.label} cannot follow:`, result.reason);
      return;
    }
    // takeCharacterControl leaves the entity as it was when it throws: the squad goes on
    // without this one, and the leader stays under control
    try {
      join(result.value);
    } catch (error) {
      console.error(`[hgrp] ${member.label} cannot follow:`, error);
    }
  });
  members.sort((a, b) => team.indexOf(a.character) - team.indexOf(b.character));
  session = {
    members,
    leader: members.findIndex((member) => member.character === character),
    orbit,
    locked,
    freeCamera: undefined,
  };

  if (camera) {
    const view = session.orbit;
    CameraModeManager.switchToFollowMode(
      camera,
      {
        target: entity.id,
        offset: members[session.leader].lookAt,
        lockPointer: true,
        ...followZoomRange(camera, entity),
      },
      { yaw: view?.azimuth ?? 0, pitch: view?.elevation ?? 0.2 },
    );
  }
  emit();
}

/**
 * Hands control to the squad's `index`th member (stage order): the player's keys move it,
 * the camera turns to it, and the one let go follows it with the rest. Each keeps where it is
 * and what it plays.
 */
export function switchHGRPControl(world: World, index: number): void {
  const next = session?.members[index];
  const entity = next?.character.entity;
  if (!session || !next || !entity || index === session.leader) return;
  switchSquadLeader(world, entity, squadUnit(next.character));
  session.leader = index;
  // The look-at point eases over to the new target by the follow camera's damping
  const camera = activeCamera(world);
  camera?.tryGetComponent(CameraControlComponent)?.updateConfig({
    follow: { target: entity.id, offset: next.lookAt, ...followZoomRange(camera, entity) },
  });
  emit();
}

/**
 * Stops or resumes time in control mode: the squad, its skills, effects and particles hold
 * where they are and the player's presses are not taken, while the camera stays free to
 * orbit and zoom (World.setTimeStopped). Leaving control mode resumes it.
 */
export function setHGRPTimeStopped(world: World, stopped: boolean): void {
  if (!session || world.isTimeStopped() === stopped) return;
  // Time runs only under the follow camera: the player's keys move the character again
  if (!stopped) setHGRPFreeCamera(world, false);
  world.setTimeStopped(stopped);
  emit();
}

/**
 * Slows down or speeds up time in control mode (World.setTimeScale): the squad's animation,
 * movement, skills, effects and particles all run at `scale` times real time, the camera at
 * real time. Leaving control mode puts it back to 1.
 */
export function setHGRPTimeScale(world: World, scale: number): void {
  if (!session || world.getTimeScale() === scale) return;
  world.setTimeScale(scale);
  emit();
}

/** Whether the camera has left the character under control for the orbit camera. */
export function hgrpFreeCamera(): boolean {
  return session?.freeCamera !== undefined;
}

/**
 * While time is stopped, hands the camera from the follow camera to the orbit camera, from
 * the view it has, so it can move around the stopped scene on its own; `free` false gives it
 * back to the follow camera where it left it.
 */
export function setHGRPFreeCamera(world: World, free: boolean): void {
  if (!session || hgrpFreeCamera() === free || (free && !world.isTimeStopped())) return;
  const camera = activeCamera(world);
  const control = camera?.tryGetComponent(CameraControlComponent);
  const follow = control?.getFollowConfig();
  if (!camera || !control || !follow?.target) return;
  if (free) {
    const state = control.getFollowState();
    const subject = world.getEntityById(follow.target);
    const scale = subject?.tryGetComponent(Transform3DComponent)?.scale[0];
    if (!state?.point || !scale) return;
    const target: [number, number, number] = [state.point[0], state.point[1], state.point[2]];
    session.freeCamera = { yaw: state.yaw, pitch: state.pitch, distance: state.distance };
    CameraModeManager.switchToOrbitMode(camera);
    cameraViews().setPose(
      { azimuth: state.yaw, elevation: state.pitch, distance: state.distance * scale, target },
      { animate: false },
    );
  } else {
    const view = session.freeCamera!;
    session.freeCamera = undefined;
    CameraModeManager.switchToFollowMode(camera, { ...follow, target: follow.target }, view);
  }
  emit();
}

// The follow camera zooms over the free camera's distance range, which is in world units; the
// follow camera measures its distance in units of its target's scale
function followZoomRange(
  camera: Entity,
  target: Entity,
): { minDistance: number; maxDistance: number } | undefined {
  const orbit = camera.tryGetComponent(CameraControlComponent)?.getOrbitConfig();
  const scale = target.tryGetComponent(Transform3DComponent)?.scale[0];
  if (!orbit || !scale) return undefined;
  return { minDistance: orbit.minDistance / scale, maxDistance: orbit.maxDistance / scale };
}

// World units per metre of the squad's formation led by `character`
function squadUnit(character: HGRPStageCharacter): number {
  return hgrpStage.globalScale * character.scale;
}

/**
 * Takes `character` out of control mode: the character under control ends it, a follower
 * leaves the squad and goes back to its row slot and what it played.
 */
export function releaseHGRPCharacter(world: World, character: HGRPStageCharacter): void {
  if (!session) return;
  const index = session.members.findIndex((member) => member.character === character);
  if (index < 0) return;
  if (index === session.leader) {
    exitHGRPControl(world);
    return;
  }
  const [member] = session.members.splice(index, 1);
  if (index < session.leader) session.leader -= 1;
  giveBack(member.character, member.playback);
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
  const { members, orbit, locked } = session;
  session = undefined;
  // What the characters are given back to plays on the world's clock
  world.setTimeStopped(false);
  world.setTimeScale(1);
  for (const member of members) giveBack(member.character, member.playback);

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
