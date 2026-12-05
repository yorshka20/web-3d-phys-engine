import { quat } from 'gl-matrix';
import { describe, expect, it } from 'vitest';
import type { LocalPose } from '../../clip/pose';
import { PoseInertializer } from '../inertialization';

// One node: at x along +X, turned `angle` about +Y
function poseAt(x: number, angle = 0): LocalPose {
  const rotation = quat.setAxisAngle(quat.create(), [0, 1, 0], angle);
  return {
    translations: Float32Array.of(x, 0, 0),
    rotations: Float32Array.from(rotation),
    scales: Float32Array.of(1, 1, 1),
  };
}

const angleOf = (pose: LocalPose) => 2 * Math.atan2(pose.rotations[1], pose.rotations[3]);

describe('PoseInertializer', () => {
  it('passes the pose through until an inertialization starts', () => {
    const inertializer = new PoseInertializer(1);
    const pose = poseAt(1, 0.5);
    inertializer.apply(pose, 0.1);
    inertializer.apply(pose, 0.1, 0.3);
    expect(pose.translations[0]).toBe(1);
    expect(inertializer.decaying).toBe(false);
  });

  it('decays from the last output into the target, at rest by the end', () => {
    const inertializer = new PoseInertializer(1);
    inertializer.apply(poseAt(1, 1), 0.1);
    inertializer.apply(poseAt(1, 1), 0.1);
    // Cut to a target at the origin, unturned
    const outputs: number[][] = [];
    for (let frame = 1; frame <= 40; frame++) {
      const pose = poseAt(0);
      inertializer.apply(pose, 0.01, frame === 1 ? 0.3 : undefined);
      outputs.push([pose.translations[0], angleOf(pose)]);
    }
    // One frame in, still nearly where it was
    expect(outputs[0][0]).toBeGreaterThan(0.99);
    expect(outputs[0][1]).toBeGreaterThan(0.99);
    // Monotonic toward the target, never past it
    for (let i = 1; i < outputs.length; i++) {
      expect(outputs[i][0]).toBeLessThanOrEqual(outputs[i - 1][0] + 1e-9);
      expect(outputs[i][0]).toBeGreaterThanOrEqual(0);
      expect(outputs[i][1]).toBeLessThanOrEqual(outputs[i - 1][1] + 1e-6);
    }
    expect(outputs[14][0]).toBeCloseTo(0.5, 1);
    expect(outputs[29][0]).toBe(0);
    expect(outputs[29][1]).toBe(0);
    expect(inertializer.decaying).toBe(false);
  });

  it('keeps the speed the pose was moving toward the target with, ending sooner', () => {
    const approach = (speed: number) => {
      const inertializer = new PoseInertializer(1);
      inertializer.apply(poseAt(1 + speed * 0.01), 0.01);
      inertializer.apply(poseAt(1), 0.01);
      const pose = poseAt(0);
      inertializer.apply(pose, 0.01, 0.3);
      return pose.translations[0];
    };
    // Moving toward the target at 10 units/s: about 0.1 closer after a hundredth
    expect(approach(10)).toBeCloseTo(0.9, 1);
    expect(approach(10)).toBeLessThan(approach(0));
    // Moving away does not overshoot: it decays as if at rest
    expect(approach(-10)).toBeCloseTo(approach(0), 6);
  });

  it('holds while paused and drops everything on a jump', () => {
    const inertializer = new PoseInertializer(1);
    inertializer.apply(poseAt(1), 0.1);
    let pose = poseAt(0);
    inertializer.apply(pose, 0.01, 0.3);
    const first = pose.translations[0];
    pose = poseAt(0);
    inertializer.apply(pose, 0);
    expect(pose.translations[0]).toBeCloseTo(first, 6);
    pose = poseAt(0);
    inertializer.apply(pose, 0.01, 0);
    expect(pose.translations[0]).toBe(0);
    expect(inertializer.decaying).toBe(false);
  });
});
