import { mat4, vec3 } from 'gl-matrix';
import { describe, expect, it } from 'vitest';
import { growByTransformedBox } from '../bounds';

describe('growByTransformedBox', () => {
  it('matches the box around the eight transformed corners', () => {
    const box = { min: [-1, 0, 2], max: [3, 1, 5] };
    const m = mat4.fromRotationTranslationScale(
      mat4.create(),
      [0.2, -0.5, 0.3, 0.787],
      [4, -2, 7],
      [1.5, -0.5, 2],
    );
    const expectedMin = vec3.fromValues(Infinity, Infinity, Infinity);
    const expectedMax = vec3.fromValues(-Infinity, -Infinity, -Infinity);
    for (let i = 0; i < 8; i++) {
      const corner = vec3.fromValues(
        i & 1 ? box.max[0] : box.min[0],
        i & 2 ? box.max[1] : box.min[1],
        i & 4 ? box.max[2] : box.min[2],
      );
      vec3.transformMat4(corner, corner, m);
      vec3.min(expectedMin, expectedMin, corner);
      vec3.max(expectedMax, expectedMax, corner);
    }
    const min = vec3.fromValues(Infinity, Infinity, Infinity);
    const max = vec3.fromValues(-Infinity, -Infinity, -Infinity);
    growByTransformedBox(min, max, m, box);
    for (let a = 0; a < 3; a++) {
      expect(min[a]).toBeCloseTo(expectedMin[a], 5);
      expect(max[a]).toBeCloseTo(expectedMax[a], 5);
    }
  });
});
