import { SkeletonComponent } from '@ecs/components/rendering/SkeletonComponent';
import { ActiveCameraTag } from '@ecs/components/rendering/camera/ActiveCameraTag';
import { CameraControlComponent } from '@ecs/components/rendering/camera/CameraControlComponent';
import type { OrbitView } from '@ecs/components/rendering/camera/CameraControlTypes';
import type { Entity } from '@ecs/core/ecs/Entity';
import type { World } from '@ecs/core/ecs/World';
import {
  type ControlledPlayback,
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
} from './characters';
import {
  hgrpActionClips,
  hgrpLocomotionSet,
  LOCOMOTION_CLIPS,
  LOCOMOTION_STAND,
} from './locomotionSet';

// Control mode: one character on the stage walks, runs and sprints under the player's keys,
// with a third-person camera on it (design pose-graph §7). The locomotion is a body type's
// shared set (`_common/<bodyType>`): its in-place gait cycles, blended by ground speed at the
// speeds they are animated for and kept in step by their phase curve, entered through a start
// toward the asked direction and left through a stop on the foot the cycle stands on; Space
// jumps off the foot the cycle stands on and lands back into the cycle or the stand. A tap of
// a direction key from a stand turns on the spot toward it.

// Placeholders until the export carries the game's MovementSetting (`_maxJumpHeight`,
// `_gravity`), in the Avatar's normalized units (≈ m): the jump climbs this high
const JUMP_HEIGHT = 1;
const GRAVITY = 9.81;
// The export's head joint: the camera looks at its standing height
const HEAD_JOINT = 'Bip001_Head';
const BODY_TYPE_FOLDER = /^_common\/([^/]+)\//;

interface ControlSession {
  character: HGRPStageCharacter;
  bodyType: string;
  // What the character played before, given back on exit
  playback: ControlledPlayback;
  // The orbit view the camera returns to; a locked orbit keeps following its subject
  orbit: OrbitView | undefined;
  locked: boolean;
}

let session: ControlSession | undefined;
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

function activeCamera(world: World): Entity | undefined {
  return world.getEntitiesWithComponents([ActiveCameraTag, CameraControlComponent])[0];
}

function modelOf(character: HGRPStageCharacter): GLTFModel | undefined {
  return assetRegistry.getAssetDescriptor<'gltf'>(character.assetId)?.rawData as
    | GLTFModel
    | undefined;
}

/**
 * Puts `character` under the player's control, moving with `bodyType`'s locomotion: its gait
 * cycles load first, the character keeps what it plays until they are there. Another character
 * under control is let go first.
 */
export async function enterHGRPControl(
  world: World,
  character: HGRPStageCharacter,
  bodyType: string,
): Promise<void> {
  const model = modelOf(character);
  const entity = character.entity;
  const rig = model?.humanoid?.rig;
  if (!entity || !model || !rig) {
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
  // The character's own attack and skill
  const actions = hgrpActionClips(
    character.source.clips.filter((clip) => clip.own).map((clip) => clip.name),
  );
  await Promise.all(
    [...actions.combo, ...(actions.skill ? [actions.skill] : [])].map(async (name) => {
      // The index is into the clip list as it stands once the clip is attached: an attach
      // replaces the list
      const index = await ensureHGRPClip(character, name);
      byName.set(name, model.animations![index]);
    }),
  );
  const locomotion = hgrpLocomotionSet(bodyType, (suffix) => loaded.get(suffix), named);
  const set = { ...locomotion, actions: { ...locomotion.actions, ...actions } };

  const lookAt: [number, number, number] = [
    character.anchor[0],
    headHeight(character, model),
    character.anchor[2],
  ];

  if (session) exitHGRPControl(world);

  const camera = activeCamera(world);
  const orbit = camera?.tryGetComponent(CameraControlComponent)?.getOrbitGoal();
  const locked = cameraViews().isLocked();
  const playback = takeCharacterControl(world, entity, {
    name: `locomotion ${bodyType}`,
    set,
    clip: (name) => {
      const clip = byName.get(name);
      if (!clip) throw new Error(`[hgrp] ${character.label}: ${name} did not load`);
      return clip;
    },
    scale: rig.scale,
    pivot: character.anchor,
    jumpHeight: JUMP_HEIGHT,
    gravity: GRAVITY,
  });
  session = { character, bodyType, playback, orbit, locked };

  if (camera) {
    const view = session.orbit;
    CameraModeManager.switchToFollowMode(
      camera,
      { target: entity.id, offset: lookAt },
      { yaw: view?.azimuth ?? 0, pitch: view?.elevation ?? 0.2 },
    );
  }
  emit();
}

/** Gives the character back to the stage: its row slot, what it played and the orbit camera. */
export function exitHGRPControl(world: World): void {
  if (!session) return;
  const { character, playback, orbit, locked } = session;
  session = undefined;
  const entity = character.entity;
  if (entity) releaseCharacterControl(entity, playback);
  applyHGRPPlacement(character);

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
