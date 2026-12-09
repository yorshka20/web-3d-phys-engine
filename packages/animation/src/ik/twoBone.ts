import { quat, type ReadonlyVec3, vec3 } from 'gl-matrix';

const ab = vec3.create();
const at = vec3.create();
const ba = vec3.create();
const bc = vec3.create();
const axis = vec3.create();
const bent = vec3.create();

const clamp = (value: number, min: number, max: number) => Math.min(Math.max(value, min), max);
const angleBetween = (u: ReadonlyVec3, v: ReadonlyVec3) =>
  Math.acos(clamp(vec3.dot(u, v) / Math.max(vec3.length(u) * vec3.length(v), 1e-12), -1, 1));

/**
 * Analytic two-bone IK (law of cosines): the rotations that bring the chain `root` → `mid` →
 * `end` (hip, knee, ankle) to put `end` on `target`, keeping both bones' lengths. The chain bends
 * in the plane it already bends in; when it is straight, in the plane holding `pole`. A target
 * out of reach is approached along the line to it, the chain stretched just short of straight.
 *
 * Both outputs are rotations in the points' space: `outMid` turns the mid joint about its own
 * position, `outRoot` then turns the whole chain about the root. A joint's new orientation in
 * that space is therefore `outRoot · outMid · midRotation` for the mid joint and
 * `outRoot · rootRotation` for the root.
 */
export function solveTwoBone(
  root: ReadonlyVec3,
  mid: ReadonlyVec3,
  end: ReadonlyVec3,
  target: ReadonlyVec3,
  pole: ReadonlyVec3,
  outRoot: quat,
  outMid: quat,
): void {
  vec3.subtract(ab, mid, root);
  vec3.subtract(at, target, root);
  vec3.subtract(ba, root, mid);
  vec3.subtract(bc, end, mid);
  const upper = vec3.length(ab);
  const lower = vec3.length(bc);
  const reach = clamp(vec3.length(at), Math.abs(upper - lower) + 1e-6, upper + lower - 1e-6);

  // The knee's interior angle now, and the one that puts the end at the wanted distance
  const midNow = angleBetween(ba, bc);
  const midWanted = Math.acos(
    clamp((upper * upper + lower * lower - reach * reach) / (2 * upper * lower), -1, 1),
  );

  // Turning the lower bone about this axis folds the knee (bc toward ba); a straight chain
  // folds so the end swings away from the pole, which leaves the knee on the pole's side
  vec3.cross(axis, bc, ba);
  if (vec3.squaredLength(axis) < 1e-12 * vec3.squaredLength(bc) * vec3.squaredLength(ba)) {
    vec3.subtract(axis, pole, mid);
    vec3.cross(axis, axis, bc);
  }
  vec3.normalize(axis, axis);
  quat.setAxisAngle(outMid, axis, midNow - midWanted);

  // Where the end sits once the knee is set, and the least turn about the root that aims it at
  // the target
  vec3.transformQuat(bent, bc, outMid);
  vec3.add(bent, bent, mid);
  vec3.subtract(bent, bent, root);
  vec3.normalize(bent, bent);
  vec3.normalize(at, at);
  quat.rotationTo(outRoot, bent, at);
}
