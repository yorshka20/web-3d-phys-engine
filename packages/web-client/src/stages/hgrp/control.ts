import { CharacterMovementComponent } from '@ecs/components/movement/CharacterMovementComponent';
import { LocomotionAnimComponent } from '@ecs/components/movement/LocomotionAnimComponent';
import { MoveIntentComponent, type Gait } from '@ecs/components/movement/MoveIntentComponent';
import { PlayerControlComponent } from '@ecs/components/movement/PlayerControlComponent';
import { AnimGraphComponent } from '@ecs/components/rendering/AnimGraphComponent';
import { SkeletonComponent } from '@ecs/components/rendering/SkeletonComponent';
import { ActiveCameraTag } from '@ecs/components/rendering/camera/ActiveCameraTag';
import { CameraControlComponent } from '@ecs/components/rendering/camera/CameraControlComponent';
import type { OrbitView } from '@ecs/components/rendering/camera/CameraControlTypes';
import type { Entity } from '@ecs/core/ecs/Entity';
import type { World } from '@ecs/core/ecs/World';
import { CameraModeManager } from '@ecs/systems/rendering/CameraModeManager';
import { stanceSpeedOf } from '@renderer/animation/gait';
import type { AnimGraphDef } from '@renderer/animation/graph';
import { AnimGraphInstance, compileAnimGraph } from '@renderer/animation/program';
import type { GLTFModel } from '@renderer/assets/GltfModel';
import { assetRegistry } from '@renderer/webGPU/core/AssetRegistry';
import { cameraViews } from '../../ui/camera/views';
import {
  applyHGRPPlacement,
  ensureHGRPClip,
  hasHGRPAvatar,
  type HGRPStageCharacter,
} from './characters';

// Control mode: one character on the stage walks, runs and sprints under the player's keys,
// with a third-person camera on it (design pose-graph §7). The locomotion is a body type's
// shared set (`_common/<bodyType>`): its in-place gait cycles, blended by ground speed at the
// speeds they are animated for and kept in step by their phase curve.

const GAIT_CYCLES = {
  idle: 'idle_loop',
  walk: 'walk_loop',
  run: 'run_loop',
  sprint: 'sprint_loop',
} as const;
// The phase curve every gait cycle carries (0 → 1 over a cycle)
const PHASE_CURVE = 'SG_TimeRef';
const SPEED_PARAM = 'speed';
// The export's head joint: the camera looks at its standing height
const HEAD_JOINT = 'Bip001_Head';
const BODY_TYPE_FOLDER = /^_common\/([^/]+)\//;

interface ControlSession {
  character: HGRPStageCharacter;
  bodyType: string;
  // What the character played before, given back on exit
  playback: Pick<AnimGraphComponent, 'graph' | 'playing' | 'speed'>;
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
    if (bodyType && gaitClipName(bodyType, 'idle') === clip.name) types.add(bodyType);
  }
  return [...types].sort();
}

/** Whether the character can be controlled: it moves with humanoid clips, so needs an Avatar. */
export function canControlHGRPCharacter(character: HGRPStageCharacter): boolean {
  return Boolean(character.entity) && hasHGRPAvatar(character);
}

function gaitClipName(bodyType: string, gait: keyof typeof GAIT_CYCLES): string {
  return `_common/${bodyType}/A_actor_${bodyType}_${GAIT_CYCLES[gait]}`;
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
  const gaits = Object.keys(GAIT_CYCLES) as (keyof typeof GAIT_CYCLES)[];
  const indices = await Promise.all(
    gaits.map((gait) => ensureHGRPClip(character, gaitClipName(bodyType, gait))),
  );
  const clips = Object.fromEntries(gaits.map((gait, i) => [gait, model.animations![indices[i]]]));
  // The cycles' ground speeds, in the character's model units: the clips' normalized units
  // times this Avatar's human scale, the body's size the solve plays them at
  const gaitSpeeds = {} as Record<Gait, number>;
  for (const gait of ['walk', 'run', 'sprint'] as const) {
    const speed = stanceSpeedOf(clips[gait]);
    if (speed === undefined) {
      throw new Error(`[hgrp] ${clips[gait].name} carries no body transform or feet to pace`);
    }
    gaitSpeeds[gait] = speed * rig.scale;
  }

  const lookAt: [number, number, number] = [
    character.anchor[0],
    headHeight(character, model),
    character.anchor[2],
  ];

  if (session) exitHGRPControl(world);

  const playback = entity.getComponent<AnimGraphComponent>(AnimGraphComponent.componentName);
  const camera = activeCamera(world);
  const control = camera?.tryGetComponent(CameraControlComponent);
  session = {
    character,
    bodyType,
    playback: { graph: playback.graph, playing: playback.playing, speed: playback.speed },
    orbit: control?.getOrbitGoal(),
    locked: cameraViews().isLocked(),
  };

  const locomotion: AnimGraphDef = {
    name: `locomotion ${bodyType}`,
    params: { [SPEED_PARAM]: { type: 'float' } },
    root: {
      kind: 'blend1d',
      param: SPEED_PARAM,
      sync: PHASE_CURVE,
      children: [
        { at: 0, node: { kind: 'clip', clip: clips.idle.name } },
        { at: gaitSpeeds.walk, node: { kind: 'clip', clip: clips.walk.name } },
        { at: gaitSpeeds.run, node: { kind: 'clip', clip: clips.run.name } },
        { at: gaitSpeeds.sprint, node: { kind: 'clip', clip: clips.sprint.name } },
      ],
    },
  };
  playback.graph = new AnimGraphInstance(compileAnimGraph(locomotion));
  playback.playing = true;
  playback.speed = 1;

  entity.addComponent(world.createComponent(MoveIntentComponent, {}));
  entity.addComponent(world.createComponent(PlayerControlComponent, {}));
  entity.addComponent(
    world.createComponent(CharacterMovementComponent, {
      gaitSpeeds,
      pivot: [character.anchor[0], character.anchor[1], character.anchor[2]],
    }),
  );
  entity.addComponent(world.createComponent(LocomotionAnimComponent, { speedParam: SPEED_PARAM }));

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
  if (entity) {
    for (const component of [
      MoveIntentComponent,
      PlayerControlComponent,
      CharacterMovementComponent,
      LocomotionAnimComponent,
    ]) {
      entity.removeComponent(component.componentName);
    }
    Object.assign(
      entity.getComponent<AnimGraphComponent>(AnimGraphComponent.componentName),
      playback,
    );
  }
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
