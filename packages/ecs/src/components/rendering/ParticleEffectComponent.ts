import type { VfxEffect } from '@renderer/assets/vfx/types';
import { Component } from '../../core/ecs/Component';
import type {
  ParticleEffectResources,
  ParticleEffectSimulation,
} from '../../systems/rendering/particles/ParticleEffectSimulation';

/**
 * Where an effect's time comes from. `free` advances with the frame time unless `paused` (its
 * time can still be set through `elapsed`, a rewind re-simulating). `clip` follows the time
 * the host entity's clip has played (SkeletonComponent.elapsed, which runs on through a looping
 * clip's wraps): a paused host freezes the effect, a seek back re-simulates it.
 */
export type ParticleEffectClock =
  | { kind: 'free'; paused?: boolean }
  | { kind: 'clip'; host: string };

export interface ParticleEffectProps {
  effect: VfxEffect;
  resources: ParticleEffectResources;
  clock: ParticleEffectClock;
  // Clip clock: the host's played time the effect started at (effect time = elapsed -
  // startTime)
  startTime?: number;
  // Effect time at which every system stops emitting (finishWhenExit)
  stopEmittingAt?: number;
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
    this.elapsed = 0;
    this.finished = false;
    this.simulation = undefined;
    this.meshes = undefined;
  }
}
