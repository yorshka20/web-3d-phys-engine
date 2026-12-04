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
import { stanceSpeedOf } from '@animation/locomotion/gait';
import { takeoffTimeOf } from '@animation/locomotion/takeoff';
import type {
  AnimCondition,
  AnimGraphDef,
  AnimNodeDef,
  AnimTransitionDef,
} from '@animation/graph/graph';
import { AnimGraphInstance, compileAnimGraph } from '@animation/graph/program';
import { animatorHash, sampleClipParameter } from '@animation/clip/parameters';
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

// Control mode: one character on the stage walks, runs and sprints under the player's keys,
// with a third-person camera on it (design pose-graph §7). The locomotion is a body type's
// shared set (`_common/<bodyType>`): its in-place gait cycles, blended by ground speed at the
// speeds they are animated for and kept in step by their phase curve, entered through a start
// toward the asked direction and left through a stop on the foot the cycle stands on; Space
// jumps off the foot the cycle stands on and lands back into the cycle or the stand. A tap of
// a direction key from a stand turns on the spot toward it.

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
const PARAMS = {
  speed: 'speed',
  moving: 'moving',
  turn: 'turn',
  gait: 'gait',
  jumping: 'jumping',
} as const;
// The turn on the spot's parameters (LocomotionAnimSystem steers them)
const TURN_PARAMS = {
  face: 'face',
  angleA: 'turnA',
  angleB: 'turnB',
  onA: 'turnOnA',
  again: 'turnAgain',
} as const;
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
/**
 * The turns on the spot, by the turn they are animated for (radians, positive to the left),
 * blended by the angle a turn sets out on; the root motion is warped to land on it exactly.
 */
const TURNS: readonly { clip: string; at: number }[] = [
  { clip: 'idle_turn_r_180', at: -Math.PI },
  { clip: 'idle_turn_r_90', at: -Math.PI / 2 },
  { clip: 'idle_turn_l_0', at: 0 },
  { clip: 'idle_turn_l_90', at: Math.PI / 2 },
  { clip: 'idle_turn_l_180', at: Math.PI },
];
// A stand turns toward a way to face further off than this; nearer, it stays as it is (the
// client's least angle a turn chains on)
const TURN_ABOVE = (20 * Math.PI) / 180;
// Raised while a turn just entered may still take a new angle; another turn follows only
// after it
const NEW_TURN_CURVE = 'isDuringNewTurnInsitu';
/**
 * The turns about on the move, toward the side the clip turns to (`l` turns left): a walk's in
 * step, carried by the code; a sprint's slides and runs off under its own root motion. A run
 * turns about with the sprint's: the set has no run pivot.
 */
const PIVOTS: Record<'walk' | 'sprint', Record<Foot, string>> = {
  walk: { l: 'walk_pivot_l', r: 'walk_pivot_r' },
  sprint: { l: 'sprint_pivot_l', r: 'sprint_pivot_r' },
};
// Moving, an asked direction further off the facing than this turns about with a pivot; the
// client's threshold (CharacterPivotComponentData.minPivotAngle) is not exported
const PIVOT_ABOVE = (3 * Math.PI) / 4;
// A walk's pivot has turned about by half its length and walks on in step from there
const WALK_PIVOT_EXIT = 0.5;
// The stops, one per foot it plants; a body type may lack one or both of a gait's
const STOPS: Record<Gait, readonly string[]> = {
  walk: ['walk_stop_l', 'walk_stop_r'],
  run: ['run_stop_l', 'run_stop_r'],
  sprint: ['sprint_stop_l', 'sprint_stop_r'],
};
/**
 * The jumps, by the ground speed they take off at (the stand's 0 and the gait cycles'): each
 * kind's start off either foot, and the fall and landing that follow a start by the same foot
 * — the one it holds up through the flight. A body type may lack any of them; a speed takes
 * the nearest kind it has.
 */
const FEET = ['l', 'r'] as const;
type Foot = (typeof FEET)[number];
const JUMP_STARTS: Partial<Record<GaitCycle, string>> = {
  idle: 'idle_jump_start',
  run: 'run_jump_start',
  sprint: 'sprint_jump_start',
};
const JUMP_LANDS: Partial<Record<GaitCycle, string>> = {
  idle: 'idle_jump_land',
  walk: 'walk_jump_land',
  run: 'run_jump_land',
  sprint: 'sprint_jump_land',
};
const FALL = 'fall_loop';
const footed = (clip: string, foot: Foot) => `${clip}_${foot}`;
// The curve marking which foot a clip stands on (its sign); a jump start begins on its own
const FOOT_CURVE = 'SG_FootMark';
// Held at 1 while a landing must play on, 0 once it may hand over
const BLOCK_CURVE = 'BlockTransition';
// Placeholders until the export carries the game's MovementSetting (`_maxJumpHeight`,
// `_gravity`), in the Avatar's normalized units (≈ m): the jump climbs this high
const JUMP_HEIGHT = 1;
const GRAVITY = 9.81;
// Crossfade lengths, seconds
const START_BLEND = 0.15;
const CYCLE_BLEND = 0.2;
const SETTLE_BLEND = 0.3;
// A start hands over to the cycle, and a stop settles into the stand, this far through
const START_EXIT = 0.9;
const STOP_EXIT = 0.9;
// A jump's start goes into the fall this far through, if the character is still in the air
const JUMP_EXIT = 0.9;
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
    ...TURNS.map((turn) => turn.clip),
    ...Object.values(PIVOTS).flatMap((sides) => Object.values(sides)),
    ...GAITS.flatMap((gait) => [...STARTS[gait].map((start) => start.clip), ...STOPS[gait]]),
    ...[...Object.values(JUMP_STARTS), ...Object.values(JUMP_LANDS), FALL].flatMap((clip) =>
      FEET.map((foot) => footed(clip, foot)),
    ),
  ].filter((suffix) => pool.has(named(suffix)));
  const loaded = new Map<string, AnimationClip>();
  await Promise.all(
    wanted.map(async (suffix) => {
      const index = await ensureHGRPClip(character, named(suffix));
      loaded.set(suffix, model.animations![index]);
    }),
  );
  const cycle = (gait: GaitCycle): AnimationClip => {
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

  // The game holds one takeoff delay for every start (MovementSetting `_jumpDelay`); until it
  // is exported, the median of the starts' own takeoffs
  const takeoffs = Object.values(JUMP_STARTS)
    .flatMap((clip) => FEET.map((foot) => loaded.get(footed(clip, foot))))
    .map((clip) => clip && takeoffTimeOf(clip))
    .filter((time): time is number => time !== undefined)
    .sort((a, b) => a - b);
  const jumpDelay = takeoffs[takeoffs.length >> 1];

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

  const footHash = animatorHash(FOOT_CURVE);
  const {
    graph: locomotion,
    jumps,
    turns,
  } = locomotionGraph(bodyType, gaitSpeeds, (suffix) => {
    const clip = loaded.get(suffix);
    return clip && { name: named(suffix), foot: sampleClipParameter(clip.parameters, footHash, 0) };
  });
  playback.graph = new AnimGraphInstance(compileAnimGraph(locomotion));
  playback.playing = true;
  playback.speed = 1;

  entity.addComponent(world.createComponent(MoveIntentComponent, {}));
  entity.addComponent(world.createComponent(PlayerControlComponent, {}));
  entity.addComponent(
    world.createComponent(CharacterMovementComponent, {
      gaitSpeeds,
      pivot: [character.anchor[0], character.anchor[1], character.anchor[2]],
      jumpHeight: jumps && jumpDelay !== undefined ? JUMP_HEIGHT * rig.scale : 0,
      jumpDelay,
      gravity: GRAVITY * rig.scale,
    }),
  );
  entity.addComponent(
    world.createComponent(LocomotionAnimComponent, {
      params: turns ? { ...PARAMS, turnInPlace: TURN_PARAMS } : PARAMS,
    }),
  );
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

// A body-type clip of the locomotion: its name, and the foot mark it begins on (undefined
// where it carries none)
interface LocomotionClip {
  name: string;
  foot: number | undefined;
}

/**
 * The locomotion state machine: stand, start, move, stop, jump. `clip` gives a body-type clip
 * by its suffix, undefined where the body type lacks it; `jumps` is whether it can jump.
 *
 * - **idle** stands; asked to move, it starts in the asked gait toward the asked direction;
 *   asked to face further off than TURN_ABOVE (a tapped direction), it turns on the spot.
 * - **turn_a / turn_b** turn on the spot (TURNS blended by the turn's angle, its root motion
 *   warped onto it), alternately, so that a turn can follow one that has not faded out yet
 *   when the way to face moves on; once it stops blocking it starts as the stand does when
 *   asked to move, and settles into the stand at its end.
 * - **start_<gait>_<i>** steps off (STARTS), moved by the code; near its end it hands over to
 *   the cycle in step, or stops if let go.
 * - **move** is the gait cycles blended by speed, in step (the stand at 0, so slowing below a
 *   walk eases into it); let go, it stops in the gait it is closest to, or settles to the stand
 *   when barely moving.
 * - **pivot_<kind>_<side>** turns about while moving, or stopping, asked further off than
 *   PIVOT_ABOVE: a walk's pivot at a walk, the sprint's above it; it goes on into the cycle
 *   in step, or stops if let go.
 * - **stop_<gait>** brakes on the foot the cycle stands on (a select of the gait's stops,
 *   entered in step), carried by its root motion; it settles into the stand, or goes back to
 *   the cycle when asked to move again. A gait without stops of its own stops with the next
 *   slower gait's.
 * - **jump_<kind>_<foot>** takes off from any state on the ground, the kind nearest the
 *   ground speed, off the foot the source stands on (its foot mark, where it has one); held in
 *   the air it goes into **fall_<foot>**, and back on the ground into **land_<kind>_<foot>**,
 *   which hands over to the cycle in step once it stops blocking, or settles into the stand.
 */
function locomotionGraph(
  bodyType: string,
  gaitSpeeds: Record<Gait, number>,
  clip: (suffix: string) => LocomotionClip | undefined,
): { graph: AnimGraphDef; jumps: boolean; turns: boolean } {
  const named = (suffix: string): string | undefined => clip(suffix)?.name;
  const needed = (suffix: string): string => {
    const name = named(suffix);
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
  const released = { curve: BLOCK_CURVE, op: '<', value: 0.5 } as const;

  const turnStates = turnInPlaceStates(clip, states, transitions, still);

  // Each gait's stop state, or the next slower gait's where it has none
  const stopOf = {} as Record<Gait, string>;
  for (const gait of GAITS) {
    const stops = STOPS[gait].map(named).filter((name): name is string => name !== undefined);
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
    const starts = STARTS[gait].filter((start) => named(start.clip) !== undefined);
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
        ...turnStates.map((from) => ({
          from,
          to: name,
          when: [...when, released],
          duration: START_BLEND,
        })),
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

  pivotStates(clip, gaitSpeeds, stopOf, states, transitions);

  const grounded = Object.keys(states);
  const jumps = jumpStates(clip, gaitSpeeds, grounded, stopOf, states, transitions);

  return {
    graph: {
      name: `locomotion ${bodyType}`,
      params: {
        [PARAMS.speed]: { type: 'float' },
        [PARAMS.moving]: { type: 'bool' },
        [PARAMS.turn]: { type: 'float' },
        [PARAMS.gait]: { type: 'float' },
        [PARAMS.jumping]: { type: 'bool' },
        [TURN_PARAMS.face]: { type: 'float' },
        [TURN_PARAMS.angleA]: { type: 'float' },
        [TURN_PARAMS.angleB]: { type: 'float' },
        [TURN_PARAMS.onA]: { type: 'bool' },
        [TURN_PARAMS.again]: { type: 'bool' },
      },
      root: { kind: 'stateMachine', entry: 'idle', states, transitions },
    },
    jumps,
    turns: turnStates.length > 0,
  };
}

/**
 * Adds the turn on the spot's two states and their transitions among themselves and to the
 * stand (see locomotionGraph), and returns their names; none where the body type has no turn.
 */
function turnInPlaceStates(
  clip: (suffix: string) => LocomotionClip | undefined,
  states: Record<string, AnimNodeDef>,
  transitions: AnimTransitionDef[],
  still: AnimCondition,
): string[] {
  const children = TURNS.flatMap(({ clip: suffix, at }) => {
    const turn = clip(suffix);
    return turn ? [{ at, node: { kind: 'clip', clip: turn.name, loop: false } as const }] : [];
  });
  if (children.length === 0) return [];
  const pair = [
    { state: 'turn_a', angle: TURN_PARAMS.angleA, onA: false },
    { state: 'turn_b', angle: TURN_PARAMS.angleB, onA: true },
  ];
  for (const [i, { state, angle, onA }] of pair.entries()) {
    states[state] = { kind: 'blend1d', param: angle, children };
    // The stand enters the state the last turn did not play in
    const next = { param: TURN_PARAMS.onA, op: '==', value: onA } as const;
    for (const side of [
      { param: TURN_PARAMS.face, op: '>', value: TURN_ABOVE },
      { param: TURN_PARAMS.face, op: '<', value: -TURN_ABOVE },
    ] as const) {
      transitions.push({
        from: 'idle',
        to: state,
        when: [still, next, side],
        duration: START_BLEND,
      });
    }
    transitions.push(
      {
        from: state,
        to: pair[1 - i].state,
        when: [
          still,
          { param: TURN_PARAMS.again, op: '==', value: true },
          { curve: NEW_TURN_CURVE, op: '<', value: 0 },
        ],
        duration: START_BLEND,
      },
      { from: state, to: 'idle', exitTime: STOP_EXIT, duration: SETTLE_BLEND },
    );
  }
  return pair.map(({ state }) => state);
}

/**
 * Adds the jump's states and transitions to the locomotion (see locomotionGraph): into a
 * start from each of the `grounded` states, then fall and landing. False, adding nothing,
 * where the body type lacks a start or a landing.
 */
function jumpStates(
  clip: (suffix: string) => LocomotionClip | undefined,
  gaitSpeeds: Record<Gait, number>,
  grounded: readonly string[],
  stopOf: Readonly<Record<Gait, string>>,
  states: Record<string, AnimNodeDef>,
  transitions: AnimTransitionDef[],
): boolean {
  const speedOf = (kind: GaitCycle) => (kind === 'idle' ? 0 : gaitSpeeds[kind]);
  // Each kind's clips by foot, of the kinds the body type has any of
  const kinds = (table: Partial<Record<GaitCycle, string>>) =>
    (Object.keys(table) as GaitCycle[])
      .map((kind) => ({
        kind,
        clips: FEET.map((foot) => ({ foot, clip: clip(footed(table[kind]!, foot)) })).filter(
          (entry): entry is { foot: Foot; clip: LocomotionClip } => entry.clip !== undefined,
        ),
      }))
      .filter((entry) => entry.clips.length > 0)
      .sort((a, b) => speedOf(a.kind) - speedOf(b.kind));
  const starts = kinds(JUMP_STARTS);
  const lands = kinds(JUMP_LANDS);
  if (starts.length === 0 || lands.length === 0) return false;

  const jumping = { param: PARAMS.jumping, op: '==', value: true } as const;
  const down = { param: PARAMS.jumping, op: '==', value: false } as const;
  // The speed band each kind takes: nearer its speed than its neighbours'
  const band = (list: readonly { kind: GaitCycle }[], i: number): AnimCondition[] => {
    const when: AnimCondition[] = [];
    const [slower, faster] = [list[i - 1], list[i + 1]];
    const speed = speedOf(list[i].kind);
    if (slower) {
      when.push({ param: PARAMS.speed, op: '>=', value: (speedOf(slower.kind) + speed) / 2 });
    }
    if (faster) {
      when.push({ param: PARAMS.speed, op: '<', value: (speed + speedOf(faster.kind)) / 2 });
    }
    return when;
  };

  // Landings first: a landing is on the ground, and takes off again as the other states do
  const landings: { kind: GaitCycle; foot: Foot; state: string }[] = [];
  for (const { kind, clips } of lands) {
    for (const { foot, clip: land } of clips) {
      const state = `land_${kind}_${foot}`;
      states[state] = { kind: 'clip', clip: land.name, loop: false };
      landings.push({ kind, foot, state });
    }
  }

  // Taking off comes before anything else a state on the ground may do
  const takeoffs: AnimTransitionDef[] = [];
  const airborne: { state: string; foot: Foot }[] = [];
  starts.forEach(({ kind, clips }, i) => {
    const when = [jumping, ...band(starts, i)];
    for (const { foot, clip: start } of clips) {
      const state = `jump_${kind}_${foot}`;
      states[state] = { kind: 'clip', clip: start.name, loop: false };
      airborne.push({ state, foot });
    }
    for (const from of [...grounded, ...landings.map((landing) => landing.state)]) {
      // Off the foot the source stands on, where both feet have a start and the source and
      // starts carry the foot mark; else the first start there is
      if (clips.length > 1) {
        for (const { foot, clip: start } of clips) {
          if (!start.foot) continue;
          takeoffs.push({
            from,
            to: `jump_${kind}_${foot}`,
            when: [...when, { curve: FOOT_CURVE, op: start.foot > 0 ? '>' : '<', value: 0 }],
            duration: START_BLEND,
          });
        }
      }
      takeoffs.push({ from, to: `jump_${kind}_${clips[0].foot}`, when, duration: START_BLEND });
    }
  });
  transitions.unshift(...takeoffs);

  for (const foot of FEET) {
    const fall = clip(footed(FALL, foot));
    if (!fall) continue;
    const state = `fall_${foot}`;
    states[state] = { kind: 'clip', clip: fall.name };
    for (const start of airborne.filter((entry) => entry.foot === foot)) {
      transitions.push({
        from: start.state,
        to: state,
        exitTime: JUMP_EXIT,
        duration: CYCLE_BLEND,
      });
    }
    airborne.push({ state, foot });
  }

  lands.forEach(({ kind, clips }, i) => {
    const when = [down, ...band(lands, i)];
    // Onto the landing by the foot held up, or the kind's other where it lacks that one
    for (const { state, foot } of airborne) {
      const land = clips.find((entry) => entry.foot === foot) ?? clips[0];
      transitions.push({
        from: state,
        to: `land_${kind}_${land.foot}`,
        when,
        duration: START_BLEND,
      });
    }
  });
  // Once a landing stops blocking it goes on as the cycle does: into the cycle while asked to
  // move, else a landing that runs on stops in its gait, in step, and one from a stand settles
  for (const { kind, state } of landings) {
    const released = { curve: BLOCK_CURVE, op: '<', value: 0.5 } as const;
    transitions.push({
      from: state,
      to: 'move',
      when: [{ param: PARAMS.moving, op: '==', value: true }, released],
      duration: CYCLE_BLEND,
      sync: PHASE_CURVE,
    });
    if (kind !== 'idle') {
      transitions.push({
        from: state,
        to: stopOf[kind],
        when: [{ param: PARAMS.moving, op: '==', value: false }, released],
        duration: CYCLE_BLEND,
        sync: PHASE_CURVE,
      });
    }
    transitions.push({ from: state, to: 'idle', exitTime: STOP_EXIT, duration: SETTLE_BLEND });
  }
  return true;
}

/**
 * Adds the pivots and their transitions (see locomotionGraph): into one from the cycle, toward
 * the side asked, the kind by the speed band; out of it into the cycle or a stop, in step.
 */
function pivotStates(
  clip: (suffix: string) => LocomotionClip | undefined,
  gaitSpeeds: Record<Gait, number>,
  stopOf: Readonly<Record<Gait, string>>,
  states: Record<string, AnimNodeDef>,
  transitions: AnimTransitionDef[],
): void {
  const moving = { param: PARAMS.moving, op: '==', value: true } as const;
  const still = { param: PARAMS.moving, op: '==', value: false } as const;
  const released = { curve: BLOCK_CURVE, op: '<', value: 0.5 } as const;
  const runBorder = (gaitSpeeds.walk + gaitSpeeds.run) / 2;
  const kinds = [
    {
      kind: 'walk' as const,
      gaits: ['walk'] as const,
      // Stopping, it still turns about down to a slower pace: the stop sheds speed fast
      stopping: [{ param: PARAMS.speed, op: '>=', value: gaitSpeeds.walk / 4 }] as const,
      band: [
        { param: PARAMS.speed, op: '>=', value: gaitSpeeds.walk / 2 },
        { param: PARAMS.speed, op: '<', value: runBorder },
      ] as const,
    },
    {
      kind: 'sprint' as const,
      gaits: ['run', 'sprint'] as const,
      stopping: [{ param: PARAMS.speed, op: '>=', value: gaitSpeeds.walk }] as const,
      band: [{ param: PARAMS.speed, op: '>=', value: runBorder }] as const,
    },
  ];
  for (const { kind, gaits, band, stopping } of kinds) {
    for (const side of FEET) {
      const pivot = clip(PIVOTS[kind][side]);
      if (!pivot) continue;
      const state = `pivot_${kind}_${side}`;
      states[state] = { kind: 'clip', clip: pivot.name, loop: false };
      const away = {
        param: PARAMS.turn,
        op: side === 'l' ? '>' : '<',
        value: (side === 'l' ? 1 : -1) * PIVOT_ABOVE,
      } as const;
      // A key turned the other way lets go of the first before it presses the second: the
      // cycle has begun to stop by then, and the stop turns about as the cycle would. Ahead
      // of the stop's own way back into the cycle
      for (const stop of new Set(gaits.map((gait) => stopOf[gait]))) {
        transitions.unshift({
          from: stop,
          to: state,
          when: [moving, away, ...stopping],
          duration: START_BLEND,
        });
      }
      transitions.push(
        { from: 'move', to: state, when: [moving, away, ...band], duration: START_BLEND },
        {
          from: state,
          to: stopOf[kind],
          when: [still, ...(kind === 'sprint' ? [released] : [])],
          duration: CYCLE_BLEND,
          sync: PHASE_CURVE,
        },
      );
      if (kind === 'walk') {
        transitions.push({
          from: state,
          to: 'move',
          exitTime: WALK_PIVOT_EXIT,
          duration: CYCLE_BLEND,
          sync: PHASE_CURVE,
        });
      } else {
        transitions.push(
          {
            from: state,
            to: 'move',
            when: [moving, released],
            duration: CYCLE_BLEND,
            sync: PHASE_CURVE,
          },
          {
            from: state,
            to: 'move',
            exitTime: START_EXIT,
            duration: CYCLE_BLEND,
            sync: PHASE_CURVE,
          },
        );
      }
    }
  }
}
