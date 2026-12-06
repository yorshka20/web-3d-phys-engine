import type { VfxEffect } from '@renderer/assets/vfx/types';
import { Component } from '../../core/ecs/Component';
import type { SocketFollow } from './SocketComponent';
import type { ParticleEffectResources } from '@renderer/assets/vfx/resources';
import type { ParticleEffectSimulation } from '../../systems/rendering/particles/ParticleEffectSimulation';

/**
 * Where an effect's time comes from. `free` advances with the frame time unless `paused` (its
 * time can still be set through `elapsed`, a rewind re-simulating). `clip` follows the time
 * the host entity's clip has played (its state's clock, AnimPlayback.elapsed, which runs on
 * through a looping clip's wraps): a paused host freezes the effect, a seek back re-simulates
 * it.
 */
export type ParticleEffectClock =
  | { kind: 'free'; paused?: boolean }
  | { kind: 'clip'; host: string };

/** A stretch of the host's clip play in effect time: from `from` on, the host plays `clip`. */
export interface EffectEmitterSegment {
  // Effect time the stretch starts at
  from: number;
  // Index into the host model's animations
  clip: number;
  // The clip's played time at `from` (its state's clock, AnimPlayback.elapsed)
  played: number;
  loop: boolean;
  // Clip seconds per played second
  speed: number;
}

/**
 * An effect root carried on a node of an animated host, described so that its pose at any
 * effect time can be evaluated from the host's clips: host world x the root placed on node
 * (model space) x local the way its SocketComponent places it (placeOnSocket).
 */
export interface EffectEmitter {
  host: string;
  // Index into the host model's nodes
  node: number;
  // From the node's frame to the effect root, column-major 4x4
  local: Float32Array;
  follow: SocketFollow | undefined;
  // In `from` order, the first from 0
  segments: EffectEmitterSegment[];
}

export interface ParticleEffectProps {
  effect: VfxEffect;
  resources: ParticleEffectResources;
  clock: ParticleEffectClock;
  // Clip clock: the host's played time the effect started at (effect time = elapsed -
  // startTime)
  startTime?: number;
  // Effect time at which every system stops emitting
  stopEmittingAt?: number;
  // Where the root was at past effect times, for world-space particles born before a jump
  emitter?: EffectEmitter;
  // A one-shot effect: ParticleSimulationSystem removes its entity once it has finished
  removeWhenFinished?: boolean;
}

/**
 * One playing instance of a cooked particle effect. ParticleSimulationSystem simulates it and
 * writes its batches into the entity's ParticleRenderComponent; EffectMeshSystem draws its mesh
 * renderers as mesh entities of their own. The entity's Transform3D world matrix (parentMatrix
 * included, so a SocketComponent carries it) is the effect root.
 */
export class ParticleEffectComponent extends Component {
  static componentName = 'ParticleEffect';

  effect!: VfxEffect;
  resources!: ParticleEffectResources;
  clock: ParticleEffectClock = { kind: 'free' };
  startTime = 0;
  stopEmittingAt: number | undefined = undefined;
  emitter: EffectEmitter | undefined = undefined;
  removeWhenFinished = false;
  // Free clock: effect seconds elapsed
  elapsed = 0;
  // Nothing alive and nothing left to emit; the spawner may remove the entity
  finished = false;
  // Owned by ParticleSimulationSystem, created on the first update
  simulation: ParticleEffectSimulation | undefined = undefined;
  // Owned by EffectMeshSystem: the mesh renderer entities spawned for `resources`
  meshes: { resources: ParticleEffectResources; entities: string[] } | undefined = undefined;

  constructor(props: ParticleEffectProps) {
    super(ParticleEffectComponent.componentName);
    this.assign(props);
  }

  private assign(props: ParticleEffectProps): void {
    this.effect = props.effect;
    this.resources = props.resources;
    this.clock = props.clock;
    this.startTime = props.startTime ?? 0;
    this.stopEmittingAt = props.stopEmittingAt;
    this.emitter = props.emitter;
    this.removeWhenFinished = props.removeWhenFinished ?? false;
  }

  /** Effect seconds simulated so far. */
  get time(): number {
    return this.simulation?.time ?? 0;
  }

  /** Stop emitting now; live particles play out their lifetime. */
  stopEmitting(): void {
    this.stopEmittingAt = this.time;
  }

  recreate(props: ParticleEffectProps): void {
    this.reset();
    this.assign(props);
  }

  reset(): void {
    super.reset();
    this.clock = { kind: 'free' };
    this.startTime = 0;
    this.stopEmittingAt = undefined;
    this.emitter = undefined;
    this.removeWhenFinished = false;
    this.elapsed = 0;
    this.finished = false;
    this.simulation = undefined;
    this.meshes = undefined;
  }
}
