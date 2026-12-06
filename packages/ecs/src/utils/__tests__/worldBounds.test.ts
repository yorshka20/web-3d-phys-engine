import { describe, expect, it } from 'vitest';
import { enclosingSphere } from '../worldBounds';

describe('enclosingSphere', () => {
  it('is undefined for no spheres and the sphere itself for one', () => {
    expect(enclosingSphere([])).toBeUndefined();
    const one = { center: [1, 2, 3] as [number, number, number], radius: 2 };
    expect(enclosingSphere([one])).toBe(one);
  });

  it('encloses a row by its farthest-apart pair', () => {
    const sphere = enclosingSphere([
      { center: [0, 0, 0], radius: 1 },
      { center: [2, 0, 0], radius: 1 },
      { center: [6, 0, 0], radius: 1 },
    ])!;
    expect(sphere.center[0]).toBeCloseTo(3);
    expect(sphere.radius).toBeCloseTo(4);
  });

  it('keeps a sphere that already holds the others', () => {
    const big = { center: [0, 0, 0] as [number, number, number], radius: 10 };
    expect(enclosingSphere([big, { center: [1, 0, 0], radius: 1 }])).toBe(big);
  });
});
