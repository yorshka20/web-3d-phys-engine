import type { ReadonlyMat4, vec3 } from 'gl-matrix';

/** An axis-aligned box: min xyz, max xyz. */
export interface BoxBounds {
  min: ArrayLike<number>;
  max: ArrayLike<number>;
}

/**
 * Grows `min`/`max` by the axis-aligned box around `box` carried by the affine `matrix`
 * (Arvo's method: the transformed center, plus each axis's extent through the absolute
 * matrix — the same box as transforming all eight corners).
 */
export function growByTransformedBox(
  min: vec3,
  max: vec3,
  matrix: ReadonlyMat4,
  box: BoxBounds,
): void {
  const cx = (box.min[0] + box.max[0]) * 0.5;
  const cy = (box.min[1] + box.max[1]) * 0.5;
  const cz = (box.min[2] + box.max[2]) * 0.5;
  const ex = (box.max[0] - box.min[0]) * 0.5;
  const ey = (box.max[1] - box.min[1]) * 0.5;
  const ez = (box.max[2] - box.min[2]) * 0.5;
  const m = matrix;
  for (let a = 0; a < 3; a++) {
    const center = m[a] * cx + m[a + 4] * cy + m[a + 8] * cz + m[a + 12];
    const extent = Math.abs(m[a]) * ex + Math.abs(m[a + 4]) * ey + Math.abs(m[a + 8]) * ez;
    min[a] = Math.min(min[a], center - extent);
    max[a] = Math.max(max[a], center + extent);
  }
}
