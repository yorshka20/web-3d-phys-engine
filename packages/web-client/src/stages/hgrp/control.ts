import { CharacterMovementComponent } from '@ecs/components/movement/CharacterMovementComponent';
import { LocomotionAnimComponent } from '@ecs/components/movement/LocomotionAnimComponent';
import { MoveIntentComponent, type Gait } from '@ecs/components/movement/MoveIntentComponent';
import { PlayerControlComponent } from '@ecs/components/movement/PlayerControlComponent';
import { AnimGraphComponent } from '@ecs/components/rendering/AnimGraphComponent';
import { RootMotionComponent } from '@ecs/components/rendering/RootMotionComponent';
import { SkeletonComponent } from '@ecs/components/rendering/SkeletonComponent';
import { ActiveCameraTag } from '@ecs/components/rendering/camera/ActiveCameraTag';
import { CameraControlComponent } from '@ecs/components/rendering/camera/CameraControlComponent';
import type { OrbitView } from '@ecs/components/rendering/camera/CameraControlTypes';
import type { Entity } from '@ecs/core/ecs/Entity';
import type { World } from '@ecs/core/ecs/World';
import { CameraModeManager } from '@ecs/systems/rendering/CameraModeManager';
import { stanceSpeedOf } from '@renderer/animation/gait';
import type {
  AnimCondition,
  AnimGraphDef,
  AnimNodeDef,
  AnimTransitionDef,
} from '@renderer/animation/graph';
import { AnimGraphInstance, compileAnimGraph } from '@renderer/animation/program';
import type { GLTFAnimation, GLTFModel } from '@renderer/assets/GltfModel';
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
// speeds they are animated for and kept in step by their phase curve, entered through a start
// toward the asked direction and left through a stop on the foot the cycle stands on.

const GAIT_CYCLES = {
  idle: 'idle_loop',
  walk: 'walk_loop',
  run: 'run_loop',
  sprint: 'sprint_loop',
} as const;
type GaitCycle = keyof typeof GAIT_CYCLES;
const GAITS = ['walk', 'run', 'sprint'] as const;
// The phase curve the gait cycles, starts and stops carry: 0 → 1 over a cycle, from the left
// foot's step
const PHASE_CURVE = 'SG_TimeRef';
const PARAMS = { speed: 'speed', moving: 'moving', turn: 'turn', gait: 'gait' } as const;
// The clips' numbering of the gaits (their GaitMark curve); LocomotionAnimSystem's too
const GAIT_MARK: Record<Gait, number> = { walk: 1, run: 2, sprint: 3 };

/**
 * The starts out of a stand, by the turn toward the asked direction they are animated for
 * (radians, positive to the left: the clip turns the body by that much before it steps off).
 * A walk starts at 0°, 90° or 180° either way; a run or a sprint ahead, or over a shoulder
 * into the back half. The first start whose turn is nearest the asked one plays.
 */
const STARTS: Record<Gait, readonly { clip: string; turn: number }[]> = {
  walk: [
    { clip: 'walk_start_r_0_l', turn: 0 },
    { clip: 'walk_start_l_90_r', turn: Math.PI / 2 },
    { clip: 'walk_start_r_90_l', turn: -Math.PI / 2 },
    { clip: 'walk_start_l_180_r', turn: Math.PI },
    { clip: 'walk_start_r_180_l', turn: -Math.PI },
  ],
  run: [
    { clip: 'run_start_l', turn: 0 },
    { clip: 'run_start_lb', turn: (3 * Math.PI) / 4 },
    { clip: 'run_start_rb', turn: (-3 * Math.PI) / 4 },
  ],
  sprint: [
    { clip: 'sprint_start_l', turn: 0 },
    { clip: 'sprint_start_lb', turn: (3 * Math.PI) / 4 },
    { clip: 'sprint_start_rb', turn: (-3 * Math.PI) / 4 },
  ],
};
// The stops, one per foot it plants; a body type may lack one or both of a gait's
const STOPS: Record<Gait, readonly string[]> = {
  walk: ['walk_stop_l', 'walk_stop_r'],
  run: ['run_stop_l', 'run_stop_r'],
  sprint: ['sprint_stop_l', 'sprint_stop_r'],
};
// Crossfade lengths, seconds
const START_BLEND = 0.15;
const CYCLE_BLEND = 0.2;
const SETTLE_BLEND = 0.3;
// A start hands over to the cycle, and a stop settles into the stand, this far through
const START_EXIT = 0.9;
const STOP_EXIT = 0.9;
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
    if (bodyType && commonClipName(bodyType, GAIT_CYCLES.idle) === clip.name) types.add(bodyType);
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
  const wanted = [
    ...Object.values(GAIT_CYCLES),
    ...GAITS.flatMap((gait) => [...STARTS[gait].map((start) => start.clip), ...STOPS[gait]]),
  ].filter((suffix) => pool.has(named(suffix)));
  const loaded = new Map<string, GLTFAnimation>();
  await Promise.all(
    wanted.map(async (suffix) => {
      const index = await ensureHGRPClip(character, named(suffix));
      loaded.set(suffix, model.animations![index]);
    }),
  );
  const cycle = (gait: GaitCycle): GLTFAnimation => {
    const clip = loaded.get(GAIT_CYCLES[gait]);
    if (!clip) throw new Error(`[hgrp] ${bodyType} has no ${GAIT_CYCLES[gait]}`);
    return clip;
  };
  // The cycles' ground speeds, in the character's model units: the clips' normalized units
  // times this Avatar's human scale, the body's size the solve plays them at
  const gaitSpeeds = {} as Record<Gait, number>;
  for (const gait of GAITS) {
    const speed = stanceSpeedOf(cycle(gait));
    if (speed === undefined) {
      throw new Error(`[hgrp] ${cycle(gait).name} carries no body transform or feet to pace`);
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

  const locomotion = locomotionGraph(bodyType, gaitSpeeds, (suffix) =>
    loaded.has(suffix) ? named(suffix) : undefined,
  );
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
  entity.addComponent(world.createComponent(LocomotionAnimComponent, { params: PARAMS }));
  entity.addComponent(world.createComponent(RootMotionComponent, {}));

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
      RootMotionComponent,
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

/**
 * The locomotion state machine: stand, start, move, stop. `clip` names a body-type clip by its
 * suffix, undefined where the body type lacks it.
 *
 * - **idle** stands; asked to move, it starts in the asked gait toward the asked direction.
 * - **start_<gait>_<i>** steps off (STARTS), moved by the code; near its end it hands over to
 *   the cycle in step, or stops if let go.
 * - **move** is the gait cycles blended by speed, in step (the stand at 0, so slowing below a
 *   walk eases into it); let go, it stops in the gait it is closest to, or settles to the stand
 *   when barely moving.
 * - **stop_<gait>** brakes on the foot the cycle stands on (a select of the gait's stops,
 *   entered in step), carried by its root motion; it settles into the stand, or goes back to
 *   the cycle when asked to move again. A gait without stops of its own stops with the next
 *   slower gait's.
 */
function locomotionGraph(
  bodyType: string,
  gaitSpeeds: Record<Gait, number>,
  clip: (suffix: string) => string | undefined,
): AnimGraphDef {
  const needed = (suffix: string): string => {
    const name = clip(suffix);
    if (!name) throw new Error(`[hgrp] ${bodyType} has no ${suffix}`);
    return name;
  };
  const states: Record<string, AnimNodeDef> = {
    idle: { kind: 'clip', clip: needed(GAIT_CYCLES.idle) },
    move: {
      kind: 'blend1d',
      param: PARAMS.speed,
      sync: PHASE_CURVE,
      children: [
        { at: 0, node: { kind: 'clip', clip: needed(GAIT_CYCLES.idle) } },
        ...GAITS.map((gait) => ({
          at: gaitSpeeds[gait],
          node: { kind: 'clip', clip: needed(GAIT_CYCLES[gait]) } as const,
        })),
      ],
    },
  };
  const transitions: AnimTransitionDef[] = [];
  const moving = { param: PARAMS.moving, op: '==', value: true } as const;
  const still = { param: PARAMS.moving, op: '==', value: false } as const;

  // Each gait's stop state, or the next slower gait's where it has none
  const stopOf = {} as Record<Gait, string>;
  for (const gait of GAITS) {
    const stops = STOPS[gait].map(clip).filter((name): name is string => name !== undefined);
    if (stops.length > 0) {
      stopOf[gait] = `stop_${gait}`;
      states[stopOf[gait]] = {
        kind: 'select',
        children: stops.map((name) => ({ kind: 'clip', clip: name, loop: false })),
      };
    } else {
      const slower = GAITS[GAITS.indexOf(gait) - 1];
      if (!slower) throw new Error(`[hgrp] ${bodyType} has no ${gait} stop`);
      stopOf[gait] = stopOf[slower];
    }
  }

  for (const gait of GAITS) {
    const starts = STARTS[gait].filter((start) => clip(start.clip) !== undefined);
    if (starts.length === 0) throw new Error(`[hgrp] ${bodyType} has no ${gait} start`);
    starts.forEach((start, i) => {
      const name = `start_${gait}_${i}`;
      states[name] = { kind: 'clip', clip: needed(start.clip), loop: false };
      // The asked turn falls in this start's share: nearer its turn than any other's
      const when: AnimCondition[] = [
        moving,
        { param: PARAMS.gait, op: '==', value: GAIT_MARK[gait] },
      ];
      for (const other of starts) {
        if (other === start) continue;
        const border = (start.turn + other.turn) / 2;
        when.push({ param: PARAMS.turn, op: other.turn > start.turn ? '<' : '>=', value: border });
      }
      transitions.push(
        { from: 'idle', to: name, when, duration: START_BLEND },
        { from: name, to: 'move', exitTime: START_EXIT, duration: CYCLE_BLEND, sync: PHASE_CURVE },
        { from: name, to: stopOf[gait], when: [still], duration: CYCLE_BLEND, sync: PHASE_CURVE },
      );
    });
  }

  // Let go in the cycle: settle when barely moving, else stop in the nearest gait
  transitions.push({
    from: 'move',
    to: 'idle',
    when: [still, { param: PARAMS.speed, op: '<', value: gaitSpeeds.walk / 2 }],
    duration: SETTLE_BLEND,
  });
  GAITS.forEach((gait, i) => {
    const when: AnimCondition[] = [still];
    const slower = GAITS[i - 1];
    const faster = GAITS[i + 1];
    if (slower) {
      when.push({
        param: PARAMS.speed,
        op: '>=',
        value: (gaitSpeeds[slower] + gaitSpeeds[gait]) / 2,
      });
    }
    if (faster) {
      when.push({
        param: PARAMS.speed,
        op: '<',
        value: (gaitSpeeds[gait] + gaitSpeeds[faster]) / 2,
      });
    }
    transitions.push({
      from: 'move',
      to: stopOf[gait],
      when,
      duration: CYCLE_BLEND,
      sync: PHASE_CURVE,
    });
  });
  for (const stop of new Set(Object.values(stopOf))) {
    transitions.push(
      { from: stop, to: 'move', when: [moving], duration: CYCLE_BLEND, sync: PHASE_CURVE },
      { from: stop, to: 'idle', exitTime: STOP_EXIT, duration: SETTLE_BLEND },
    );
  }

  return {
    name: `locomotion ${bodyType}`,
    params: {
      [PARAMS.speed]: { type: 'float' },
      [PARAMS.moving]: { type: 'bool' },
      [PARAMS.turn]: { type: 'float' },
      [PARAMS.gait]: { type: 'float' },
    },
    root: { kind: 'stateMachine', entry: 'idle', states, transitions },
  };
}
