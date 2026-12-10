import { PARTICLE_INSTANCE } from '@renderer/frame/types';
import type { VfxAnimation, VfxEffect } from '@renderer/assets/vfx/types';
import { mat4 } from 'gl-matrix';
import { describe, expect, it } from 'vitest';
import { EffectPose } from '../effectPose';
import { effect, IDENTITY, run, simulate, system } from './fixtures';

// The root plus node 1 below it, which `animation` keys
function animated(animation: Partial<VfxAnimation>, base: VfxEffect = effect()): VfxEffect {
  return {
    ...base,
    nodes: [
      ...base.nodes,
      {
        name: 'moving',
        parent: 0,
        position: [0, 0, 0],
        rotation: [0, 0, 0, 1],
        scale: [1, 1, 1],
        active: true,
      },
    ],
    animations: [
      {
        clip: 'clip',
        rate: 1,
        frames: 3,
        loop: false,
        speed: 1,
        tracks: [{ node: 1, position: [0, 0, 0, 1, 0, 0, 2, 0, 0] }],
        ...animation,
      },
    ],
  };
}

function xAt(pose: EffectPose, time: number): number {
  const out = mat4.create();
  pose.at(time);
  pose.nodeToRoot(1, out);
  return out[12];
}

describe('EffectPose', () => {
  it('interpolates between frames and holds the last frame of a clip that does not loop', () => {
    const pose = new EffectPose(animated({}));
    expect(xAt(pose, 0.5)).toBeCloseTo(0.5, 6);
    expect(xAt(pose, 1.75)).toBeCloseTo(1.75, 6);
    expect(xAt(pose, 9)).toBeCloseTo(2, 6);
  });

  it('wraps a looping clip and plays at its state speed', () => {
    expect(xAt(new EffectPose(animated({ loop: true })), 2.5)).toBeCloseTo(0.5, 6);
    expect(xAt(new EffectPose(animated({ speed: 2 })), 0.25)).toBeCloseTo(0.5, 6);
  });

  it('rests the nodes through the effect delay and plays the clips from its end', () => {
    const base = effect();
    const pose = new EffectPose(
      animated({}, { ...base, logic: { duration: 5, loop: false, delay: 1, fadeOut: 0 } }),
    );
    expect(xAt(pose, 0.5)).toBe(0);
    expect(xAt(pose, 1.5)).toBeCloseTo(0.5, 6);
    expect(xAt(pose, 2.75)).toBeCloseTo(1.75, 6);
  });

  it('drives a renderer’s material floats and vectors, interpolated', () => {
    const pose = new EffectPose(
      animated({
        tracks: [
          {
            node: 1,
            material: {
              floats: { _TintColorAlpha: [0, 1, 1] },
              vectors: { _MainTex_ST: [1, 1, 0, 0, 1, 1, 2, 0, 1, 1, 2, 0] },
            },
          },
        ],
      }),
    );
    expect(pose.drivesMaterial(1)).toBe(true);
    expect(pose.drivesMaterial(0)).toBe(false);
    pose.at(0.25);
    expect(pose.materialAt(1)).toEqual({
      keywords: [],
      floats: { _TintColorAlpha: 0.25 },
      vectors: { _MainTex_ST: [1, 1, 0.5, 0] },
      textures: {},
    });
    expect(pose.materialAt(0)).toBeUndefined();
  });

  it('keys emission rates and trail fields, interpolated, NaN where unkeyed', () => {
    const pose = new EffectPose(
      animated({
        tracks: [
          { node: 1, emission: { rateOverTime: [0, 10, 20] }, trail: { widthScale: [1, 3, 5] } },
        ],
      }),
    );
    expect(pose.drivesEmission(1)).toBe(true);
    expect(pose.drivesTrail(0)).toBe(false);
    pose.at(1.5);
    const emission = {
      rateOverTime: 0,
      rateOverTimeMin: 0,
      rateOverDistance: 0,
      rateOverDistanceMin: 0,
    };
    pose.emissionAt(1, emission);
    expect(emission.rateOverTime).toBeCloseTo(15, 6);
    expect(emission.rateOverDistance).toBeNaN();
    const trail = { widthScale: 0, maxDistance: 0 };
    pose.trailAt(1, trail);
    expect(trail.widthScale).toBeCloseTo(4, 6);
    expect(trail.maxDistance).toBeNaN();
  });

  it('switches a node on and off with its activity track', () => {
    const fx = animated({ tracks: [{ node: 1, active: [0, 1, 1] }] });
    fx.nodes[1].active = false;
    const pose = new EffectPose(fx);
    expect(pose.canBeActive(1)).toBe(true);
    const out = mat4.create();
    pose.at(0.5);
    expect(pose.nodeToRoot(1, out)).toBe(false);
    pose.at(1);
    expect(pose.nodeToRoot(1, out)).toBe(true);
  });

  it('leaves a node off when nothing switches it on', () => {
    const fx = animated({ tracks: [] });
    fx.nodes[1].active = false;
    expect(new EffectPose(fx).canBeActive(1)).toBe(false);
  });

  it('switches a renderer on and off with its enabled track, resting at its own state', () => {
    const pose = new EffectPose(animated({ tracks: [{ node: 1, enabled: [0, 1, 0] }] }));
    expect(pose.canBeEnabled(1, false)).toBe(true);
    pose.at(0.5);
    expect(pose.enabledAt(1, false)).toBe(false);
    pose.at(1);
    expect(pose.enabledAt(1, false)).toBe(true);
    pose.at(2);
    expect(pose.enabledAt(1, true)).toBe(false);
    expect(pose.enabledAt(0, true)).toBe(true);
    expect(new EffectPose(animated({ tracks: [] })).canBeEnabled(1, false)).toBe(false);
  });

  describe('a clip sequence', () => {
    // start: x 0 → 2 over 2 s; loop: x 10 → 11 → 10 every 2 s; end: x 20 → 21 over 1 s
    function sequenced(phases: ('start' | 'loop' | 'end')[]): VfxEffect {
      const clips: Record<string, Partial<VfxAnimation>> = {
        start: { frames: 3, tracks: [{ node: 1, position: [0, 0, 0, 1, 0, 0, 2, 0, 0] }] },
        loop: {
          frames: 3,
          loop: true,
          tracks: [{ node: 1, position: [10, 0, 0, 11, 0, 0, 10, 0, 0] }],
        },
        end: { frames: 2, tracks: [{ node: 1, position: [20, 0, 0, 21, 0, 0] }] },
      };
      const fx = animated({});
      fx.logic = { duration: 5, loop: true, delay: 1, fadeOut: 0 };
      fx.animations = phases.map((phase) => ({
        ...fx.animations![0],
        ...clips[phase],
        clip: phase,
        sequence: { id: 0, phase },
      }));
      return fx;
    }

    function xAtStop(pose: EffectPose, time: number, stop: number): number {
      const out = mat4.create();
      pose.at(time, stop);
      pose.nodeToRoot(1, out);
      return out[12];
    }

    it('plays the start clip, then loops the loop clip once it is done', () => {
      const pose = new EffectPose(sequenced(['start', 'loop', 'end']));
      expect(xAtStop(pose, 0.5, Infinity)).toBe(0);
      expect(xAtStop(pose, 2, Infinity)).toBeCloseTo(1, 6);
      expect(xAtStop(pose, 3.5, Infinity)).toBeCloseTo(10.5, 6);
      expect(xAtStop(pose, 6, Infinity)).toBeCloseTo(11, 6);
    });

    it('hands over to the end clip when the effect stops, and holds its last frame', () => {
      const pose = new EffectPose(sequenced(['start', 'loop', 'end']));
      expect(xAtStop(pose, 4.5, 4)).toBeCloseTo(20.5, 6);
      expect(xAtStop(pose, 9, 4)).toBeCloseTo(21, 6);
      // Stopped before the start clip is done, the end clip cuts it short
      expect(xAtStop(pose, 1.5, 1.25)).toBeCloseTo(20.25, 6);
      // Stopped during the delay, the end clip waits for it
      expect(xAtStop(pose, 1.5, 0.5)).toBeCloseTo(20.5, 6);
    });

    it('loops from the delay without a start clip, and keeps looping without an end clip', () => {
      expect(xAtStop(new EffectPose(sequenced(['loop', 'end'])), 2, Infinity)).toBeCloseTo(11, 6);
      expect(xAtStop(new EffectPose(sequenced(['start', 'loop'])), 4, 3.5)).toBeCloseTo(11, 6);
    });

    it('settles once the end clip is done, never while the loop clip plays on', () => {
      const pose = new EffectPose(sequenced(['start', 'loop', 'end']));
      expect(pose.settled(100)).toBe(false);
      expect(pose.settled(4.5, 4)).toBe(false);
      expect(pose.settled(5, 4)).toBe(true);
      expect(new EffectPose(sequenced(['start', 'loop'])).settled(100, 4)).toBe(false);
      expect(new EffectPose(sequenced(['start'])).settled(3)).toBe(true);
    });

    it('stops the effect when its spawner says so, or when a non-looping duration is up', () => {
      const out = mat4.create();
      const stopped = simulate(sequenced(['start', 'loop', 'end']));
      stopped.advance(4.5, IDENTITY, 4);
      stopped.nodeToRoot(1, out);
      expect(out[12]).toBeCloseTo(20.5, 6);
      const timed = sequenced(['start', 'loop', 'end']);
      timed.logic = { duration: 3, loop: false, delay: 1, fadeOut: 2 };
      const sim = simulate(timed);
      sim.advance(4.5, IDENTITY, undefined);
      sim.nodeToRoot(1, out);
      expect(out[12]).toBeCloseTo(20.5, 6);
    });
  });
});

describe('animated effect simulation', () => {
  const burst = {
    rateOverTime: { kind: 'const' as const, value: 0 },
    rateOverDistance: { kind: 'const' as const, value: 0 },
    bursts: [
      {
        time: 0,
        count: { kind: 'const' as const, value: 1 },
        cycles: 1,
        interval: 0.1,
        probability: 1,
      },
    ],
  };

  it('carries a system with its animated node', () => {
    const fx = animated({}, effect(system({ simulationSpace: 'local', emission: burst })));
    fx.systems[0].node = 1;
    const sim = simulate(fx);
    run(sim, 1, 60);
    expect(sim.batches[0].count).toBe(1);
    expect(sim.batches[0].instances[PARTICLE_INSTANCE.position]).toBeCloseTo(1, 4);
  });

  it('leaves world particles where the animated node emitted them', () => {
    const fx = animated({}, effect(system({ simulationSpace: 'world', emission: burst })));
    fx.systems[0].node = 1;
    const sim = simulate(fx);
    // Born on the first step, near the clip's start; the node then moves on to x = 1
    run(sim, 1, 60);
    expect(sim.batches[0].instances[PARTICLE_INSTANCE.position]).toBeLessThan(1 / 30);
  });

  it('hides a system while its node is inactive', () => {
    const fx = animated(
      { tracks: [{ node: 1, active: [0, 1, 1] }] },
      effect(
        system({
          simulationSpace: 'local',
          emission: burst,
          startLifetime: { kind: 'const', value: 5 },
        }),
      ),
    );
    fx.systems[0].node = 1;
    fx.nodes[1].active = false;
    const sim = simulate(fx);
    run(sim, 0.5, 60);
    expect(sim.batches[0].count).toBe(0);
    run(sim, 1.5, 60);
    expect(sim.batches[0].count).toBe(1);
  });

  it('simulates a system whose renderer is disabled, and draws it once a clip enables it', () => {
    const fx = animated(
      { tracks: [{ node: 1, enabled: [0, 1, 1] }] },
      effect(
        system({
          simulationSpace: 'local',
          emission: burst,
          startLifetime: { kind: 'const', value: 5 },
        }),
      ),
    );
    fx.systems[0].node = 1;
    fx.systems[0].renderer = { ...fx.systems[0].renderer, enabled: false };
    const sim = simulate(fx);
    run(sim, 0.5, 60);
    expect(sim.batches[0].count).toBe(0);
    run(sim, 1.5, 60);
    expect(sim.batches[0].count).toBe(1);
  });

  it('emits at the rate over time a clip keys', () => {
    const fx = animated(
      { frames: 2, tracks: [{ node: 1, emission: { rateOverTime: [0, 0] } }] },
      effect(
        system({
          simulationSpace: 'local',
          emission: { ...burst, bursts: [], rateOverTime: { kind: 'const', value: 100 } },
        }),
      ),
    );
    fx.systems[0].node = 1;
    expect(run(simulate(fx), 0.5, 60).batches[0].count).toBe(0);
    fx.animations![0].tracks[0].emission!.rateOverTime = [10, 10];
    const count = run(simulate(fx), 0.5, 60).batches[0].count;
    expect(count).toBeGreaterThanOrEqual(4);
    expect(count).toBeLessThanOrEqual(6);
  });

  it('plays a system from its start when its node is switched on, and clears it when off', () => {
    const fx = animated(
      { frames: 4, tracks: [{ node: 1, active: [0, 1, 0, 0] }] },
      effect(
        system({
          simulationSpace: 'local',
          emission: burst,
          startLifetime: { kind: 'const', value: 0.5 },
        }),
      ),
    );
    fx.systems[0].node = 1;
    fx.nodes[1].active = false;
    const sim = simulate(fx);
    // The burst at the system's time 0 fires on activation (t = 1), not at the effect's spawn
    run(sim, 1.25, 60);
    expect(sim.batches[0].count).toBe(1);
    run(sim, 2.1, 60);
    expect(sim.batches[0].count).toBe(0);
    // Off for good after the clip's last frame: nothing is left to wait for
    run(sim, 3.5, 60);
    expect(sim.finished(undefined)).toBe(true);
  });

  it('leaves a system that does not play on awake stopped when its node is switched on', () => {
    const fx = animated(
      { frames: 4, tracks: [{ node: 1, active: [1, 0, 1, 1] }] },
      effect(
        system({
          simulationSpace: 'local',
          looping: true,
          playOnAwake: false,
          emission: { ...burst, bursts: [], rateOverTime: { kind: 'const', value: 10 } },
          startLifetime: { kind: 'const', value: 5 },
        }),
      ),
    );
    fx.systems[0].node = 1;
    const sim = simulate(fx);
    // Active at the spawn, which plays it
    run(sim, 0.9, 60);
    expect(sim.batches[0].count).toBeGreaterThan(0);
    run(sim, 1.5, 60);
    expect(sim.batches[0].count).toBe(0);
    run(sim, 2.9, 60);
    expect(sim.batches[0].count).toBe(0);
    fx.systems[0].playOnAwake = true;
    const awake = simulate(fx);
    run(awake, 2.9, 60);
    expect(awake.batches[0].count).toBeGreaterThan(0);
  });
});
