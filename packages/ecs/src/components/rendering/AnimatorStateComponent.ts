import { Component } from '../../core/ecs/Component';

/** A prop's own Animator in a state: the clip it plays there, on the state's clock. */
export interface AnimatorStateLayer {
  // Animation name on the host model (GLTFAnimation.name)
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
  // Its motion (GLTFAnimation.name) and whether the state loops it
  clip: string;
  loop: boolean;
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
  // By clip name (GLTFAnimation.name): the states that play it, at least one each
  byClip: ReadonlyMap<string, readonly AnimatorState[]>;
  // Whether the object this controller animates in the game carries the face rig; default true
  faceRig?: boolean;
}

/**
 * The Animator state machine of a skinned entity as far as the viewer plays it: the viewer
 * plays a clip, so which of the states sharing it the clip stands for is a choice per clip,
 * the first by default. SkeletalAnimationSystem plays the chosen state's prop layers beside
 * the clip; whatever else hangs off a state reads the same choice.
 */
export class AnimatorStateComponent extends Component {
  static componentName = 'AnimatorState';

  byClip: ReadonlyMap<string, readonly AnimatorState[]> = new Map();
  // Whether the object this controller animates in the game carries the face rig
  // (SkeletalMorphComponent). Character Info's display model (CharUIModelMono) does not: while
  // one of its states plays, the clip's own face channels are the face, as in the game.
  faceRig = true;
  // The chosen state per clip, an index into byClip's list; a clip absent here plays its first
  readonly chosenStates = new Map<string, number>();
  // Whether playback follows the state machine's exit-time transitions (SkeletalAnimationSystem
  // cues the next state), as from the Character Info entrance; a clip picked by hand plays on
  // its own
  following = false;

  constructor(props: AnimatorStateProps) {
    super(AnimatorStateComponent.componentName);
    this.byClip = props.byClip;
    this.faceRig = props.faceRig ?? true;
  }

  /** The states that play `clip`, empty for a clip no state plays. */
  statesOf(clip: string): readonly AnimatorState[] {
    return this.byClip.get(clip) ?? [];
  }

  /** The index of the state `clip` plays as. */
  indexOf(clip: string): number {
    return this.chosenStates.get(clip) ?? 0;
  }

  /** The state `clip` plays as; undefined for a clip no state plays. */
  stateOf(clip: string): AnimatorState | undefined {
    return this.statesOf(clip)[this.indexOf(clip)];
  }

  /** The state at full path `path`, if one plays a clip. */
  stateAt(path: string): AnimatorState | undefined {
    for (const states of this.byClip.values()) {
      const state = states.find((candidate) => candidate.path === path);
      if (state) return state;
    }
    return undefined;
  }

  /** Makes the state at `path` the one its clip plays as. */
  enterState(path: string): AnimatorState {
    const state = this.stateAt(path);
    if (!state) throw new RangeError(`no state ${path}`);
    this.chosenStates.set(state.clip, this.statesOf(state.clip).indexOf(state));
    return state;
  }

  /** Plays `clip` as its state `index` from now on. */
  chooseState(clip: string, index: number): void {
    const count = this.statesOf(clip).length;
    if (!Number.isInteger(index) || index < 0 || index >= count) {
      throw new RangeError(`clip ${clip} has ${count} states, no state ${index}`);
    }
    this.chosenStates.set(clip, index);
  }

  recreate(props: AnimatorStateProps): void {
    this.reset();
    this.byClip = props.byClip;
    this.faceRig = props.faceRig ?? true;
  }

  reset(): void {
    super.reset();
    this.byClip = new Map();
    this.chosenStates.clear();
    this.following = false;
    this.faceRig = true;
  }
}
