import type RAPIER from '@dimforge/rapier3d-compat';
import { mat3 } from 'gl-matrix';
import { MESH_INSTANCE } from '@renderer/frame/types';

// A body's pose as a MESH_INSTANCE record: the rows of its rotation matrix, scaled, and its
// translation. The record's params are the batch maker's (createRigidProps)
export function writePose(
  out: Float32Array,
  offset: number,
  body: RAPIER.RigidBody,
  scale: number,
  m: mat3,
  pose: Float32Array,
): void {
  const t = body.translation();
  const r = body.rotation();
  pose.set([t.x, t.y, t.z, r.x, r.y, r.z, r.w]);
  writePosed(out, offset, pose, 0, scale, m);
}

// A pose (position, then quaternion) as a MESH_INSTANCE record, as writePose
export function writePosed(
  out: Float32Array,
  offset: number,
  pose: Float32Array,
  at: number,
  scale: number,
  m: mat3,
): void {
  // Column-major: row i is m[i], m[i + 3], m[i + 6]
  mat3.multiplyScalar(
    m,
    mat3.fromQuat(m, [pose[at + 3], pose[at + 4], pose[at + 5], pose[at + 6]]),
    scale,
  );
  out.set([m[0], m[3], m[6], pose[at]], offset + MESH_INSTANCE.row0);
  out.set([m[1], m[4], m[7], pose[at + 1]], offset + MESH_INSTANCE.row1);
  out.set([m[2], m[5], m[8], pose[at + 2]], offset + MESH_INSTANCE.row2);
}
