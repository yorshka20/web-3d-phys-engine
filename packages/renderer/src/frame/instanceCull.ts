import type { ReadonlyMat4 } from 'gl-matrix';

import type { BoxBounds } from '../geometry/bounds';
import {
  encodeInstanceEmission,
  type InstanceCullSet,
  MESH_INSTANCE,
  MESH_INSTANCE_FLOATS,
} from './types';

/** One batch of a cull set: its primitive's local box, and a world matrix per instance. */
export interface InstanceCullGroup {
  bounds: BoxBounds;
  matrices: readonly ReadonlyMat4[];
  // Linear HDR colour of the red channel of the batch's emission, every instance's
  emission?: readonly [number, number, number];
}

/**
 * The cull set of `groups`, group i drawn as `{ kind: 'culled', set, draw: i }`: each matrix as
 * a MESH_INSTANCE record (the affine rows, no atlas cell, the group's emission colour) and the
 * world sphere around its local box carried by it.
 */
export function buildInstanceCullSet(
  key: string,
  entityId: number,
  groups: readonly InstanceCullGroup[],
): InstanceCullSet {
  const count = groups.reduce((sum, group) => sum + group.matrices.length, 0);
  const records = new Float32Array(count * MESH_INSTANCE_FLOATS);
  const spheres = new Float32Array(count * 4);
  const draws = new Uint32Array(count);
  const ranges = new Uint32Array(groups.length * 2);
  let i = 0;
  groups.forEach(({ bounds, matrices, emission }, draw) => {
    const [hue, peak] = emission ? encodeInstanceEmission(...emission) : [0, 0];
    ranges[draw * 2] = i;
    ranges[draw * 2 + 1] = matrices.length;
    const cx = (bounds.min[0] + bounds.max[0]) * 0.5;
    const cy = (bounds.min[1] + bounds.max[1]) * 0.5;
    const cz = (bounds.min[2] + bounds.max[2]) * 0.5;
    const radius =
      Math.hypot(
        bounds.max[0] - bounds.min[0],
        bounds.max[1] - bounds.min[1],
        bounds.max[2] - bounds.min[2],
      ) * 0.5;
    for (const m of matrices) {
      const o = i * MESH_INSTANCE_FLOATS;
      records.set([m[0], m[4], m[8], m[12]], o + MESH_INSTANCE.row0);
      records.set([m[1], m[5], m[9], m[13]], o + MESH_INSTANCE.row1);
      records.set([m[2], m[6], m[10], m[14]], o + MESH_INSTANCE.row2);
      records.set([-1, 0, hue, peak], o + MESH_INSTANCE.params);
      const scale = Math.max(
        Math.hypot(m[0], m[1], m[2]),
        Math.hypot(m[4], m[5], m[6]),
        Math.hypot(m[8], m[9], m[10]),
      );
      spheres[i * 4] = m[0] * cx + m[4] * cy + m[8] * cz + m[12];
      spheres[i * 4 + 1] = m[1] * cx + m[5] * cy + m[9] * cz + m[13];
      spheres[i * 4 + 2] = m[2] * cx + m[6] * cy + m[10] * cz + m[14];
      spheres[i * 4 + 3] = radius * scale;
      draws[i] = draw;
      i++;
    }
  });
  return { key, entityId, records, spheres, draws, ranges };
}
