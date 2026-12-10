import type { VfxEffect, VfxParticleSystem } from '@renderer/assets/vfx/types';
import { mat4 } from 'gl-matrix';
import type { ParticleEffectResources, ParticleMaterial } from '@renderer/assets/vfx/resources';
import { ParticleEffectSimulation } from '../ParticleEffectSimulation';

export const resources: ParticleEffectResources = {
  materials: { fx: { material: {} as ParticleMaterial, materialKey: 'fx' } },
};

export function system(overrides: Partial<VfxParticleSystem> = {}): VfxParticleSystem {
  return {
    node: 0,
    duration: 1,
    looping: false,
    prewarm: false,
    playOnAwake: true,
    startDelay: { kind: 'const', value: 0 },
    simulationSpeed: 1,
    simulationSpace: 'local',
    scalingMode: 'hierarchy',
    seed: 1234,
    maxParticles: 1000,
    startLifetime: { kind: 'const', value: 5 },
    startSpeed: { kind: 'const', value: 0 },
    startSize: { separate: false, x: { kind: 'const', value: 1 } },
    startRotation: { separate: false, x: { kind: 'const', value: 0 } },
    startColor: { kind: 'color', color: [1, 1, 1, 1] },
    gravityModifier: { kind: 'const', value: 0 },
    randomizeRotationDirection: 0,
    emission: {
      rateOverTime: { kind: 'const', value: 0 },
      rateOverDistance: { kind: 'const', value: 0 },
      bursts: [],
    },
    renderer: {
      mode: 'billboard',
      material: 'fx',
      trailMaterial: null,
      alignment: 'view',
      sortMode: 'none',
      sortingOrder: 0,
      sortingFudge: 0,
      pivot: [0, 0, 0],
      flip: [0, 0, 0],
      lengthScale: 1,
      velocityScale: 0,
      cameraVelocityScale: 0,
      minParticleSize: 0,
      maxParticleSize: 1,
      vertexStreams: [],
    },
    ...overrides,
  };
}

export function effect(...systems: VfxParticleSystem[]): VfxEffect {
  return {
    schemaVersion: 1,
    name: 'test',
    nodes: [
      {
        name: 'root',
        parent: -1,
        position: [0, 0, 0],
        rotation: [0, 0, 0, 1],
        scale: [1, 1, 1],
        active: true,
      },
    ],
    systems,
    meshRenderers: [],
    entityVfx: [],
    preset: 'preset.json',
    unsupported: [],
  };
}

export function simulate(fx: VfxEffect): ParticleEffectSimulation {
  return new ParticleEffectSimulation(fx, resources, 'e', -1);
}

export const IDENTITY = mat4.create();

/** Advance to `time` at `hz`, from the simulation's current time, then write. */
export function run(sim: ParticleEffectSimulation, time: number, hz: number, root = IDENTITY) {
  let t = sim.time;
  const dt = 1 / hz;
  while (t + dt <= time + 1e-9) {
    t += dt;
    sim.advance(t, root, undefined);
  }
  if (t < time) sim.advance(time, root, undefined);
  sim.write(undefined);
  return sim;
}

export function counts(sim: ParticleEffectSimulation): number[] {
  return sim.systems.map((s) => s.simulation.count);
}
