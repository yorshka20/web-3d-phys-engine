import { describe, expect, it } from 'vitest';
import { curveFromKeys, unityCurve } from '../curve';

describe('curveFromKeys', () => {
  // WaterInteractSettings.rainIntensityToDrenchSmoothTimeCurve: a straight line, slopes matching
  it('runs a Hermite segment and clamps outside the keys', () => {
    const line = curveFromKeys(
      {
        keys: [
          [0, 20, -0.16, -0.16],
          [100, 4, -0.16, -0.16],
        ],
      },
      'line',
    );
    expect(line(50)).toBeCloseTo(12);
    expect(line(90)).toBeCloseTo(5.6);
    expect(line(-5)).toBe(20);
    expect(line(150)).toBe(4);
  });

  it('reads a null slope, the JSON of an infinite one, as a constant tangent', () => {
    const step = curveFromKeys(
      {
        keys: [
          [0, 1, 0, null],
          [1, 2, null, 0],
        ],
      },
      'step',
    );
    expect(step(0.5)).toBe(1);
  });

  it('agrees with the serialized AnimationCurve shape', () => {
    const tuples = curveFromKeys(
      {
        keys: [
          [0, 0.75, 0, 0],
          [0.7, 0.75, null, -0.136],
          [2, 0, -0.577, -0.577],
        ],
      },
      'a',
    );
    const serialized = unityCurve(
      {
        m_Curve: [
          { time: 0, value: 0.75, inSlope: 0, outSlope: 0, weightedMode: 0 },
          { time: 0.7, value: 0.75, inSlope: 'Infinity', outSlope: -0.136, weightedMode: 0 },
          { time: 2, value: 0, inSlope: -0.577, outSlope: -0.577, weightedMode: 0 },
        ],
        m_PreInfinity: 2,
        m_PostInfinity: 2,
      },
      'b',
    );
    for (const t of [-1, 0.3, 0.7, 1.2, 1.9, 3]) expect(tuples(t)).toBe(serialized(t));
  });
});
