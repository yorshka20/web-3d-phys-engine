import type { AnimProgram } from '@animation/graph/program';
import { Component } from '../../core/ecs/Component';

/** A prop's own Animator in a state: the clip it plays there, on the state's clock. */
export interface AnimatorStateLayer {
  // Animation name on the host model (AnimationClip.name)
  clip: string;
  loop: boolean;
  speed: number;
}

/**
 * One state of the host's Animator controller that plays a clip. The client plays a state by
 * full path on the character's Animator and on every prop's alike, and each prop plays the clip
 * of its own state of that path — which differs between states sharing one character clip
 * (camille's overview_to_weapon from the overview or from the document page).
 */
export interface AnimatorState {
  // Full path in the controller ('Base Layer.Weapon.FromEquip')
  path: string;
  // Its motion (AnimationClip.name) and whether the state loops it
  clip: string;
  loop: boolean;
  // Clip seconds per second of the state's clock; 1 when absent
  speed?: number;
  layers: readonly AnimatorStateLayer[];
  // The transition Unity takes on its own once the motion has played (no condition)
  exit?: AnimatorStateExit;
}

/** An exit-time transition: when it starts, how long the crossfade runs, where it enters. */
export interface AnimatorStateExit {
  // Full path of the state it enters
  state: string;
  // Normalized time of the state it leaves at which it starts
  exitTime: number;
  // The crossfade: seconds when `fixedDuration`, else normalized to the state it leaves
  duration: number;
  fixedDuration: boolean;
  // Normalized time of the entered state it starts at
  offset: number;
}

export interface AnimatorStateProps {
  // By clip name (AnimationClip.name): the states that play it, at least one each
  byClip: ReadonlyMap<string, readonly AnimatorState[]>;
  // Whether the object this controller animates in the game carries the face rig; default true
  faceRig?: boolean;
  // The controller as a whole, from its entry state (its exit-time transitions run on)
  controller?: { entry: string; program: AnimProgram };
}

/**
 * The Animator controller of a skinned entity as far as the viewer reads it: the states that
 * play each clip, with their props' clips and exit-time transitions. What the entity plays is
 * its animation graph (AnimGraphComponent), built from these states by whoever picks the
 * playback; whatever hangs off the playing state looks the state up here by its path.
 */
export class AnimatorStateComponent extends Component {
  static componentName = 'AnimatorState';

  byClip: ReadonlyMap<string, readonly AnimatorState[]> = new Map();
  // Whether the object this controller animates in the game carries the face rig
  // (SkeletalMorphComponent). Character Info's display model (CharUIModelMono) does not: while
  // one of its states plays, the clip's own face channels are the face, as in the game.
  faceRig = true;
  controller: { entry: string; program: AnimProgram } | undefined = undefined;
  private byPath = new Map<string, AnimatorState>();

  constructor(props: AnimatorStateProps) {
    super(AnimatorStateComponent.componentName);
    this.assign(props);
  }

  /** The states that play `clip`, empty for a clip no state plays. */
  statesOf(clip: string): readonly AnimatorState[] {
    return this.byClip.get(clip) ?? [];
  }

  /** The state at full path `path`, if one plays a clip. */
  stateAt(path: string): AnimatorState | undefined {
    return this.byPath.get(path);
  }

  recreate(props: AnimatorStateProps): void {
    this.reset();
    this.assign(props);
  }

  reset(): void {
    super.reset();
    this.byClip = new Map();
    this.byPath = new Map();
    this.faceRig = true;
    this.controller = undefined;
  }

  private assign(props: AnimatorStateProps): void {
    this.byClip = props.byClip;
    this.byPath = new Map(
      [...props.byClip.values()].flat().map((state) => [state.path, state] as const),
    );
    this.faceRig = props.faceRig ?? true;
    this.controller = props.controller;
  }
}
