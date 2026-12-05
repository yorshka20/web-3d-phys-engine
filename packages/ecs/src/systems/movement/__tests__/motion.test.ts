import { describe, expect, it } from 'vitest';
import {
  airTurn,
  airVelocity,
  brakeGround,
  fall,
  groundVelocity,
  smoothDampAngle,
  takeoffVelocity,
} from '../motion';
import { testTuning } from './tuning';

describe('movement rules', () => {
  it('accelerates toward the ask up to the cap, swinging the rest round by the friction', () => {
    const tuning = testTuning({ friction: { walk: 0, run: 2, sprint: 0 } });
    const v: [number, number] = [0, 0];
    groundVelocity(v, [0, 1], 'run', 4, tuning, 0.25);
    expect(v).toEqual([0, 2]);
    groundVelocity(v, [0, 1], 'run', 4, tuning, 0.5);
    expect(v[1]).toBeCloseTo(4, 10);
    // Asked sideways: the friction swings half the velocity round in a quarter second, the
    // acceleration adds 2 that way, the cap holds the speed
    groundVelocity(v, [1, 0], 'run', 4, tuning, 0.25);
    expect(Math.hypot(v[0], v[1])).toBeCloseTo(4, 10);
    expect(v[0] / v[1]).toBeCloseTo(4 / 2, 10);
  });

  it('brakes without an ask at its deceleration plus drag, and stops rather than reverses', () => {
    const tuning = testTuning({ brakingDeceleration: 2, brakingFriction: 1 });
    const v: [number, number] = [0, 4];
    brakeGround(v, tuning, 0.25);
    // 4 − 0.25·(2 + 4)
    expect(v[1]).toBeCloseTo(2.5, 10);
    brakeGround(v, tuning, 2);
    expect(v).toEqual([0, 0]);
  });

  it('brakes down to the cap from above it while still asked on', () => {
    const v: [number, number] = [0, 6];
    groundVelocity(v, [0, 1], 'run', 4, testTuning({ brakingDeceleration: 20 }), 0.1);
    expect(v[1]).toBeCloseTo(4, 10);
  });

  it('jumps along the ask at the gait’s takeoff speed, straight up from a stand', () => {
    const tuning = testTuning({ maxTakeoffSpeed: 4 });
    const v: [number, number] = [0, 2];
    takeoffVelocity(v, [1, 0], 'sprint', tuning);
    expect(v).toEqual([4, 0]);
    const still: [number, number] = [0, 0];
    takeoffVelocity(still, [1, 0], 'run', tuning);
    expect(still).toEqual([0, 0]);
    const unasked: [number, number] = [0, 2];
    takeoffVelocity(unasked, [0, 0], 'run', tuning);
    expect(unasked).toEqual([0, 0]);
  });

  it('steers in the air within the air speed and slows without an ask', () => {
    const tuning = testTuning({ airAcceleration: 10 });
    const v: [number, number] = [0, 2];
    airVelocity(v, [1, 0], 'run', tuning, 0.5);
    expect(Math.hypot(v[0], v[1])).toBeCloseTo(3, 10);
    // Faster than the air speed: steering keeps the speed it has, slowing toward the limit
    const fast: [number, number] = [0, 6];
    airVelocity(fast, [0, 1], 'run', tuning, 0.5);
    expect(fast[1]).toBeCloseTo(5.5, 10);
    const coasting: [number, number] = [0, 2];
    airVelocity(coasting, [0, 0], 'run', tuning, 0.5);
    expect(coasting[1]).toBeCloseTo(1, 10);
    airVelocity(coasting, [0, 0], 'run', tuning, 1);
    expect(coasting).toEqual([0, 0]);
  });

  it('holds at the apex, then falls under the falling gravity no faster than the limit', () => {
    const tuning = testTuning({
      gravity: 8,
      apexTime: 0.25,
      apexGravity: 0,
      fallingGravity: 4,
      maxFallingSpeed: 2,
    });
    const state = { height: 0, verticalSpeed: 4, apexIn: 0 };
    expect(fall(state, tuning, 0.5)).toBe(false);
    expect(state.height).toBeCloseTo(1, 10);
    expect(state.apexIn).toBeCloseTo(0.25, 10);
    fall(state, tuning, 0.25);
    expect(state.height).toBeCloseTo(1, 10);
    expect(state.verticalSpeed).toBe(0);
    // One tick at the rising gravity from rest, then the falling one
    fall(state, tuning, 0.125);
    expect(state.verticalSpeed).toBeCloseTo(-1, 10);
    fall(state, tuning, 0.125);
    expect(state.verticalSpeed).toBeCloseTo(-1.5, 10);
    fall(state, tuning, 0.25);
    expect(state.verticalSpeed).toBe(-2);
    expect(fall(state, tuning, 1)).toBe(true);
    expect(state.height).toBe(0);
  });

  it('eases an angle the short way round without passing it', () => {
    let [angle, rate] = [0.9 * Math.PI, 0];
    for (let i = 0; i < 100; i++) {
      [angle, rate] = smoothDampAngle(angle, -0.9 * Math.PI, rate, 0.2, 0.02);
      // Going up through π, never back below where it started
      expect(angle).toBeGreaterThanOrEqual(0.9 * Math.PI - 1e-9);
      expect(angle).toBeLessThanOrEqual(1.1 * Math.PI + 1e-9);
    }
    expect(angle).toBeCloseTo(1.1 * Math.PI, 3);
  });

  it('turns in the air at a speed starting at its initial and settling to its maximum', () => {
    const tuning = testTuning({
      airTurn: { initial: 4, acceleration: 1, deceleration: 2, max: 3 },
    });
    const state = { airTurnSpeed: 4 };
    const yaw = airTurn(0, [1, 0], state, tuning, 0.25);
    expect(state.airTurnSpeed).toBe(3.5);
    expect(yaw).toBeCloseTo(0.875, 10);
    airTurn(yaw, [1, 0], state, tuning, 1);
    expect(state.airTurnSpeed).toBe(3);
    expect(airTurn(0.5, [0, 0], state, tuning, 0.5)).toBe(0.5);
    expect(state.airTurnSpeed).toBe(2);
  });
});
