import type { VfxEffect } from '@renderer/assets/vfx/types';
import { Component } from '../../core/ecs/Component';
import type { ParticleEffectResources } from '../../systems/rendering/particles/ParticleEffectSimulation';
import type { SocketFollow } from './SocketComponent';

/** One effect a clip spawns when it starts playing. */
export interface ClipEffectTrigger {
  // Key into ClipEffectsComponent.effects
  effect: string;
  // The carrying node, as an index into the host model's nodes
  node: number;
  // From the node's frame to the mount the effect is authored under, column-major 4x4
  local: ArrayLike<number>;
  // How a carried root follows the mount
  follow: SocketFollow;
  // Placed where the mount is when it spawns — its point and rotation, at the firing
  // Animator object's local scale (`animatorScale`) — then left in world space
  stationary: boolean;
  animatorScale: readonly [number, number, number];
  // Removed with its live particles when its clip is left (finishWhenExit /
  // finishWhenTransition); otherwise it plays out on its own
  finishOnExit: boolean;
  // The host's EntityRenderHelper the effect follows (EntityRenderVfxComponent helper key),
  // when it hangs on that helper's own object: the effect's entity render VFX play there from
  // its start to its end (EffectInstance.PlayRenderVfx / OnStopRendererVfx on the follow
  // target). An effect on any other node has no helper to play them on.
  rendererHelper?: number;
}

export interface LoadedClipEffect {
  effect: VfxEffect;
  resources: ParticleEffectResources;
}

/** The triggers of one Animator state that plays a clip. */
export interface ClipEffectState {
  // Its path in the controller ('Base Layer.Weapon.FromEquip')
  name: string;
  triggers: readonly ClipEffectTrigger[];
}

export interface ClipEffectsProps {
  // By clip name (GLTFAnimation.name): the states that play it, at least one each
  byClip: ReadonlyMap<string, readonly ClipEffectState[]>;
}

/** An effect ClipEffectSystem spawned, by entity id. */
export interface SpawnedClipEffect {
  entity: string;
  trigger: ClipEffectTrigger;
}

/** One left over from the previous clip, still playing out. */
export interface LeftoverClipEffect {
  entity: string;
  // The new clip's played time at the change (SkeletonComponent.elapsed): a seek back before
  // it leaves that clip's past
  handoff: number;
}

/**
 * The effects a skinned entity's clips bring with them (an Animator state's effects in Unity).
 * Several states can play one clip with different effects (a page reached from two others);
 * the viewer plays a clip, not a state, so which state it stands for is a choice per clip,
 * the first by default. ClipEffectSystem spawns the chosen state's triggers when the host
 * starts playing the clip, and swaps them when the choice changes, each a
 * ParticleEffectComponent entity on the host's clip clock — effect time = played time - clip
 * start — so pausing or scrubbing the clip pauses or scrubs its effects. A trigger whose
 * effect is not in `effects` yet spawns once it is added; the clip clock makes it start where
 * it would have been.
 */
export class ClipEffectsComponent extends Component {
  static componentName = 'ClipEffects';

  byClip: ReadonlyMap<string, readonly ClipEffectState[]> = new Map();
  // The chosen state per clip, an index into byClip's list; a clip absent here plays its first
  readonly chosenStates = new Map<string, number>();
  // The effects the triggers name, filled by whoever loads them
  readonly effects = new Map<string, LoadedClipEffect>();
  // Owned by ClipEffectSystem: the clip whose effects are spawned, its spawned effects and
  // the previous clip's still playing out
  clip: string | undefined = undefined;
  spawned: SpawnedClipEffect[] = [];
  leftovers: LeftoverClipEffect[] = [];
  // The host's played time at the last update: the old clip's clock at a clip change
  lastElapsed = 0;
  // Set to drop every spawned and leftover effect on the next update and spawn the playing
  // clip's afresh: the picture of a clip at a time, with nothing carried from before
  restart = false;

  constructor(props: ClipEffectsProps) {
    super(ClipEffectsComponent.componentName);
    this.byClip = props.byClip;
  }

  /** The states that play `clip`, empty when it brings no effects. */
  statesOf(clip: string): readonly ClipEffectState[] {
    return this.byClip.get(clip) ?? [];
  }

  /** The index of the state `clip` plays as. */
  stateOf(clip: string): number {
    return this.chosenStates.get(clip) ?? 0;
  }

  /** The triggers `clip` fires as its chosen state. */
  triggersOf(clip: string): readonly ClipEffectTrigger[] {
    return this.statesOf(clip)[this.stateOf(clip)]?.triggers ?? [];
  }

  /**
   * Plays `clip` as its state `index` from now on. ClipEffectSystem replaces the effects of a
   * clip that is playing with the new state's, as if the clip had been entered through it.
   */
  chooseState(clip: string, index: number): void {
    const count = this.statesOf(clip).length;
    if (!Number.isInteger(index) || index < 0 || index >= count) {
      throw new RangeError(`clip ${clip} has ${count} states, no state ${index}`);
    }
    this.chosenStates.set(clip, index);
  }

  recreate(props: ClipEffectsProps): void {
    this.reset();
    this.byClip = props.byClip;
  }

  reset(): void {
    super.reset();
    this.byClip = new Map();
    this.chosenStates.clear();
    this.effects.clear();
    this.clip = undefined;
    this.spawned = [];
    this.leftovers = [];
    this.lastElapsed = 0;
    this.restart = false;
  }
}
