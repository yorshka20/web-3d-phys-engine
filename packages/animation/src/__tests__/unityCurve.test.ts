import { describe, expect, it } from 'vitest';
import { evaluateUnityCurve } from '../unityCurve';

describe('evaluateUnityCurve', () => {
  // WaterInteractSettings.rainIntensityToDrenchSmoothTimeCurve: a straight line, slopes matching
  const line = {
    keys: [
      [0, 20, -0.16, -0.16],
      [100, 4, -0.16, -0.16],
    ] as const,
  };

  it('runs a Hermite segment and clamps outside the keys', () => {
    expect(evaluateUnityCurve(line, 50)).toBeCloseTo(12);
    expect(evaluateUnityCurve(line, 90)).toBeCloseTo(5.6);
    expect(evaluateUnityCurve(line, -5)).toBe(20);
    expect(evaluateUnityCurve(line, 150)).toBe(4);
  });

  it('holds the left key across a constant tangent', () => {
    const step = {
      keys: [
        [0, 1, 0, Infinity],
        [1, 2, Infinity, 0],
      ] as const,
    };
    expect(evaluateUnityCurve(step, 0.5)).toBe(1);
  });
});
