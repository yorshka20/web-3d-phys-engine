import { quat, vec3 } from 'gl-matrix';
import { describe, expect, it } from 'vitest';
import { createCameraPose } from '../../camera/pose';
import {
  mmdCameraPose,
  sampleVmdCamera,
  vmdCameraTrack,
  type VmdCameraKey,
  type VmdCameraState,
} from '../camera';

// Per channel x1, x2, y1, y2: a straight line
const linear = Array.from({ length: 6 }, () => [20, 107, 20, 107]).flat();

function key(frameNum: number, overrides: Partial<VmdCameraKey> = {}): VmdCameraKey {
  return {
    frameNum,
    distance: -45,
    position: [0, 10, 0],
    rotation: [0, 0, 0],
    interpolation: linear,
    fov: 30,
    ...overrides,
  };
}

const state = (): VmdCameraState => ({
  target: vec3.create(),
  distance: 0,
  angles: vec3.create(),
  fov: 0,
});

describe('VMD camera', () => {
  it('stands in front of the model looking at its target', () => {
    const pose = mmdCameraPose(
      { target: vec3.fromValues(0, 10, 0), distance: -45, angles: vec3.create(), fov: 30 },
      0.1,
      createCameraPose(),
    );
    expect(Array.from(pose.position)).toEqual([0, expect.closeTo(1), expect.closeTo(4.5)]);
    const forward = vec3.transformQuat(vec3.create(), [0, 0, 1], pose.rotation);
    expect(Array.from(forward).map((v) => Math.round(v * 1e6) / 1e6)).toEqual([0, 0, -1]);
    expect(pose.fov).toBe(30);
  });

  it('keeps looking at its target however it is turned', () => {
    const target = vec3.fromValues(3, 12, -2);
    const pose = mmdCameraPose(
      { target, distance: -30, angles: vec3.fromValues(0.4, -1.2, 0.3), fov: 40 },
      1,
      createCameraPose(),
    );
    const forward = vec3.transformQuat(vec3.create(), [0, 0, 1], pose.rotation);
    const looked = vec3.scaleAndAdd(vec3.create(), pose.position, forward, 30);
    expect(looked[0]).toBeCloseTo(3);
    expect(looked[1]).toBeCloseTo(12);
    expect(looked[2]).toBeCloseTo(2);
    expect(quat.length(pose.rotation)).toBeCloseTo(1);
  });

  it('eases between keys and cuts between keys a frame apart', () => {
    const track = vmdCameraTrack([key(0), key(10, { distance: -25 }), key(11, { distance: -60 })])!;
    const out = state();
    sampleVmdCamera(track, 5, out);
    expect(out.distance).toBeCloseTo(-35, 0);
    sampleVmdCamera(track, 10.5, out);
    expect(out.distance).toBe(-25);
    sampleVmdCamera(track, 20, out);
    expect(out.distance).toBe(-60);
  });
});
