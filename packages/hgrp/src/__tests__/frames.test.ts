import { quat, vec3 } from 'gl-matrix';
import { describe, expect, it } from 'vitest';
import { srgbToLinear, unityEuler, unityRotation, unityVector } from '../frames';

const rotate = (q: quat, v: [number, number, number]) =>
  Array.from(vec3.transformQuat(vec3.create(), v, q));

describe('frames', () => {
  it('composes Unity Euler angles z, then x, then y', () => {
    // z 90 turns +x to +y, then x 90 turns +y to +z
    const q = unityEuler(90, 0, 90);
    rotate(q, [1, 0, 0]).forEach((c, i) => expect(c).toBeCloseTo([0, 0, 1][i]));
  });

  it('mirrors a rotation through x the way it mirrors vectors', () => {
    const unity = unityEuler(10, 40, 25);
    const v = { x: 0.3, y: -0.5, z: 0.8 };
    const rotated = rotate(unity, [v.x, v.y, v.z]);
    const expected = Array.from(unityVector({ x: rotated[0], y: rotated[1], z: rotated[2] }));
    rotate(
      unityRotation({ x: 10, y: 40, z: 25 }),
      Array.from(unityVector(v)) as [number, number, number],
    ).forEach((c, i) => expect(c).toBeCloseTo(expected[i]));
  });

  it('decodes sRGB', () => {
    expect(srgbToLinear(0)).toBe(0);
    expect(srgbToLinear(1)).toBeCloseTo(1);
    expect(srgbToLinear(0.5)).toBeCloseTo(0.214, 3);
  });
});
