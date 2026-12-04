import type { AnimationClip } from '@animation/clip/types';
import { AnimGraphInstance, compileAnimGraph } from '@animation/graph/program';
import {
  ACTION_PARAMS,
  COMBO_PARAM,
  LOCOMOTION_PARAMS,
  locomotionGraph,
  type LocomotionSet,
  TURN_IN_PLACE_PARAMS,
} from '@animation/locomotion/graph';
import { measureLocomotion } from '@animation/locomotion/measure';
import { AttackComboComponent } from '../components/combat/AttackComboComponent';
import { CharacterMovementComponent } from '../components/movement/CharacterMovementComponent';
import { LocomotionAnimComponent } from '../components/movement/LocomotionAnimComponent';
import { MoveIntentComponent } from '../components/movement/MoveIntentComponent';
import { PlayerControlComponent } from '../components/movement/PlayerControlComponent';
import { SquadComponent, type SquadSetting } from '../components/movement/SquadComponent';
import { SquadFollowerComponent } from '../components/movement/SquadFollowerComponent';
import { AnimGraphComponent } from '../components/rendering/AnimGraphComponent';
import { RootMotionComponent } from '../components/rendering/RootMotionComponent';
import type { Entity } from '../core/ecs/Entity';
import type { World } from '../core/ecs/World';

export interface ControlledCharacterOptions {
  // The graph's name, for its errors
  name: string;
  set: LocomotionSet;
  // A clip of the set by its name there; every name in the set must resolve
  clip: (name: string) => AnimationClip;
  // The clips' normalized units in the character's model units (a humanoid's human scale)
  scale: number;
  // The model-space point the character stands on and turns about
  pivot: readonly [number, number, number];
  // How high a jump climbs and the gravity it falls under, in the clips' units
  jumpHeight: number;
  gravity: number;
  // The squad leader the character follows (SquadFollowSystem drives it); without one the
  // player's keys do (PlayerControlSystem)
  follow?: Entity;
}

/** What the entity played before it was put under control. */
export type ControlledPlayback = Pick<AnimGraphComponent, 'graph' | 'playing' | 'speed'>;

// The components control adds, and takes away again
const CONTROL_COMPONENTS = [
  MoveIntentComponent,
  PlayerControlComponent,
  CharacterMovementComponent,
  LocomotionAnimComponent,
  RootMotionComponent,
  AttackComboComponent,
  SquadFollowerComponent,
  SquadComponent,
] as const;

/**
 * Puts a skinned entity under the player's keys, moving with a locomotion set: its graph
 * replaces what the entity plays, and the movement components join it (PlayerControlSystem →
 * LocomotionAnimSystem → CharacterMovementSystem drive it from then on). With `follow` it is
 * a squad follower instead, moved by SquadFollowSystem after that leader. Returns what the
 * entity played, for releaseCharacterControl.
 */
export function takeCharacterControl(
  world: World,
  entity: Entity,
  options: ControlledCharacterOptions,
): ControlledPlayback {
  const { set, scale } = options;
  const { gaitSpeeds, jumpDelay } = measureLocomotion(set, options.clip, scale);
  const { graph, jumps, turns, actions, combo } = locomotionGraph(options.name, set, gaitSpeeds);
  const program = compileAnimGraph(graph);
  // Until skill data says otherwise, a segment keeps the chain open for as long as it plays
  const segments = combo.map(({ state, clip }) => ({ state, window: options.clip(clip).duration }));

  // Everything above may throw; nothing below does, so a failed call leaves the entity as it was
  const anim = entity.getComponent<AnimGraphComponent>(AnimGraphComponent.componentName);
  const previous: ControlledPlayback = {
    graph: anim.graph,
    playing: anim.playing,
    speed: anim.speed,
  };
  anim.graph = new AnimGraphInstance(program);
  anim.playing = true;
  anim.speed = 1;

  entity.addComponent(world.createComponent(MoveIntentComponent, {}));
  entity.addComponent(
    options.follow
      ? world.createComponent(SquadFollowerComponent, { leader: options.follow.id })
      : world.createComponent(PlayerControlComponent, {}),
  );
  entity.addComponent(
    world.createComponent(CharacterMovementComponent, {
      gaitSpeeds,
      pivot: [options.pivot[0], options.pivot[1], options.pivot[2]],
      jumpHeight: jumps && jumpDelay !== undefined ? options.jumpHeight * scale : 0,
      jumpDelay,
      gravity: options.gravity * scale,
    }),
  );
  entity.addComponent(
    world.createComponent(LocomotionAnimComponent, {
      params: {
        ...LOCOMOTION_PARAMS,
        ...(turns ? { turnInPlace: TURN_IN_PLACE_PARAMS } : {}),
        ...(actions ? ACTION_PARAMS : {}),
      },
    }),
  );
  entity.addComponent(world.createComponent(RootMotionComponent, {}));
  if (segments.length > 0) {
    entity.addComponent(
      world.createComponent(AttackComboComponent, { param: COMBO_PARAM, segments }),
    );
  }
  return previous;
}

/**
 * Makes the entity a squad's leader: the characters following it (takeCharacterControl's
 * `follow`) keep the formation of `setting`, whose metres are `unit` world units.
 */
export function leadSquad(world: World, leader: Entity, setting: SquadSetting, unit: number): void {
  leader.addComponent(world.createComponent(SquadComponent, { setting, unit }));
}

/**
 * Takes the entity off the player's keys (or its squad, led or followed) and gives it back
 * what it played before.
 */
export function releaseCharacterControl(entity: Entity, previous: ControlledPlayback): void {
  for (const component of CONTROL_COMPONENTS) entity.removeComponent(component.componentName);
  Object.assign(
    entity.getComponent<AnimGraphComponent>(AnimGraphComponent.componentName),
    previous,
  );
}
