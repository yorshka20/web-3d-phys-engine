import { quat, vec3 } from 'gl-matrix';
import { describe, expect, it } from 'vitest';
import { solveTwoBone } from '../twoBone';

// Applies the solver's rotations to the chain: the new knee and ankle
function pose(root: vec3, mid: vec3, end: vec3, outRoot: quat, outMid: quat) {
  const lower = vec3.transformQuat(vec3.create(), vec3.subtract(vec3.create(), end, mid), outMid);
  const knee = vec3.add(vec3.create(), mid, lower);
  const turn = (p: vec3) =>
    vec3.add(
      vec3.create(),
      root,
      vec3.transformQuat(vec3.create(), vec3.subtract(vec3.create(), p, root), outRoot),
    );
  return { knee: turn(mid), ankle: turn(knee) };
}

describe('solveTwoBone', () => {
  const root = vec3.fromValues(0, 1, 0);
  const mid = vec3.fromValues(0, 0.5, 0.05);
  const end = vec3.fromValues(0, 0, 0);
  const pole = vec3.fromValues(0, 0.5, 1);

  it('puts the end on a reachable target and keeps the bone lengths', () => {
    for (const target of [
      vec3.fromValues(0, 0.2, 0),
      vec3.fromValues(0.1, 0.3, 0.1),
      vec3.fromValues(-0.2, 0.1, -0.05),
    ]) {
      const r = quat.create();
      const m = quat.create();
      solveTwoBone(root, mid, end, target, pole, r, m);
      const { knee, ankle } = pose(root, mid, end, r, m);
      expect(vec3.distance(ankle, target)).toBeLessThan(1e-5);
      expect(vec3.distance(knee, root)).toBeCloseTo(vec3.distance(mid, root), 6);
      expect(vec3.distance(ankle, knee)).toBeCloseTo(vec3.distance(end, mid), 6);
      // The knee keeps bending forward, toward the pole
      expect(knee[2]).toBeGreaterThan(0);
    }
  });

  it('is the identity when the end already sits on the target', () => {
    const r = quat.create();
    const m = quat.create();
    solveTwoBone(root, mid, end, end, pole, r, m);
    expect(quat.getAngle(r, quat.create())).toBeLessThan(1e-3);
    expect(quat.getAngle(m, quat.create())).toBeLessThan(1e-3);
  });

  it('bends a straight chain toward the pole', () => {
    const straight = vec3.fromValues(0, 0.5, 0);
    const r = quat.create();
    const m = quat.create();
    const target = vec3.fromValues(0, 0.3, 0);
    solveTwoBone(root, straight, end, target, pole, r, m);
    const { knee, ankle } = pose(root, straight, end, r, m);
    expect(vec3.distance(ankle, target)).toBeLessThan(1e-5);
    expect(knee[2]).toBeGreaterThan(0.1);
  });

  it('reaches toward a target out of reach', () => {
    const r = quat.create();
    const m = quat.create();
    const target = vec3.fromValues(0, -1, 0.2);
    solveTwoBone(root, mid, end, target, pole, r, m);
    const { ankle } = pose(root, mid, end, r, m);
    const toTarget = vec3.normalize(vec3.create(), vec3.subtract(vec3.create(), target, root));
    const toAnkle = vec3.normalize(vec3.create(), vec3.subtract(vec3.create(), ankle, root));
    expect(vec3.dot(toTarget, toAnkle)).toBeGreaterThan(0.9999);
  });
});
