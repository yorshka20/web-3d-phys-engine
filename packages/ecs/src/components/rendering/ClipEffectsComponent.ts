import type { VfxEffect } from '@renderer/assets/vfx/types';
import { Component } from '../../core/ecs/Component';
import type { ParticleEffectResources } from '../../systems/rendering/particles/ParticleEffectSimulation';

/** One effect a clip spawns when it starts playing. */
export interface ClipEffectTrigger {
  // Key into ClipEffectsComponent.effects
  effect: string;
  // The carrying node, as an index into the host model's nodes
  node: number;
  // From the node's frame to the effect root, column-major 4x4
  local: ArrayLike<number>;
  // Placed where the node is when it spawns, then left in world space
  stationary: boolean;
  // Stops emitting when its clip is left; its live particles play out either way
  finishOnExit: boolean;
}

export interface LoadedClipEffect {
  effect: VfxEffect;
  resources: ParticleEffectResources;
}

export interface ClipEffectsProps {
  // By clip name (GLTFAnimation.name)
  byClip: ReadonlyMap<string, readonly ClipEffectTrigger[]>;
}

/** An effect ClipEffectSystem spawned, by entity id. */
export interface SpawnedClipEffect {
  entity: string;
  trigger: ClipEffectTrigger;
}

/** One left over from the previous clip, still playing out. */
export interface LeftoverClipEffect {
  entity: string;
  // The host playhead at the clip change: a playhead back before it leaves that clip's past
  handoff: number;
}

/**
 * The effects a skinned entity's clips bring with them (an Animator state's effects in Unity).
 * ClipEffectSystem spawns a clip's triggers when the host starts playing it, each a
 * ParticleEffectComponent entity on the host's clip clock — effect time = playhead - clip
 * start — so pausing or scrubbing the clip pauses or scrubs its effects. A trigger whose
 * effect is not in `effects` yet spawns once it is added; the clip clock makes it start where
 * it would have been.
 */
export class ClipEffectsComponent extends Component {
  static componentName = 'ClipEffects';

  byClip: ReadonlyMap<string, readonly ClipEffectTrigger[]> = new Map();
  // The effects the triggers name, filled by whoever loads them
  readonly effects = new Map<string, LoadedClipEffect>();
  // Owned by ClipEffectSystem: the clip whose effects are spawned, its spawned effects and
  // the previous clip's still playing out
  clip: string | undefined = undefined;
  spawned: SpawnedClipEffect[] = [];
  leftovers: LeftoverClipEffect[] = [];
  // Set to drop every spawned and leftover effect on the next update and spawn the playing
  // clip's afresh: the picture of a clip at a time, with nothing carried from before
  restart = false;

  constructor(props: ClipEffectsProps) {
    super(ClipEffectsComponent.componentName);
    this.byClip = props.byClip;
  }

  recreate(props: ClipEffectsProps): void {
    this.reset();
    this.byClip = props.byClip;
  }

  reset(): void {
    super.reset();
    this.byClip = new Map();
    this.effects.clear();
    this.clip = undefined;
    this.spawned = [];
    this.leftovers = [];
    this.restart = false;
  }
}
