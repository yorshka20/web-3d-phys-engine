import { mat4, vec3 } from 'gl-matrix';
import { lookRotation, type CameraPose, type CameraSampler } from '../camera/pose';
import { mmdBezier } from './sample';
import { VMD_FRAME_RATE } from './vmd';

/**
 * A VMD camera's keys, in MMD's space (left-handed, +y up, MMD units): the point it looks at,
 * its distance from it along its own z (negative: in front of the point), its Euler angles
 * (radians) and its vertical field of view (degrees).
 */
export interface VmdCameraTrack {
  frames: Float32Array;
  targets: Float32Array; // 3 per key
  distances: Float32Array;
  angles: Float32Array; // 3 per key: x, y, z
  fovs: Float32Array;
  // 24 per key: for each channel (target x, y, z, angles, distance, fov) x1, y1, x2, y2 in [0, 1]
  curves: Float32Array;
}

export interface VmdCameraKey {
  frameNum: number;
  distance: number;
  position: ArrayLike<number>;
  rotation: ArrayLike<number>;
  interpolation: ArrayLike<number>;
  fov: number;
}

const CHANNELS = 6;
const ANGLES = 3;
const DISTANCE = 4;
const FOV = 5;

/** Builds the camera track from a VMD's camera keys; undefined when it has none. */
export function vmdCameraTrack(keys: readonly VmdCameraKey[]): VmdCameraTrack | undefined {
  if (keys.length === 0) return undefined;
  const byFrame = new Map<number, VmdCameraKey>();
  for (const key of keys) byFrame.set(key.frameNum, key);
  const sorted = [...byFrame.values()].sort((a, b) => a.frameNum - b.frameNum);
  const track: VmdCameraTrack = {
    frames: Float32Array.from(sorted, (key) => key.frameNum),
    targets: new Float32Array(sorted.length * 3),
    distances: Float32Array.from(sorted, (key) => key.distance),
    angles: new Float32Array(sorted.length * 3),
    fovs: Float32Array.from(sorted, (key) => key.fov),
    curves: new Float32Array(sorted.length * CHANNELS * 4),
  };
  sorted.forEach((key, k) => {
    track.targets.set(Array.from(key.position).slice(0, 3), k * 3);
    track.angles.set(Array.from(key.rotation).slice(0, 3), k * 3);
    // A camera key's 24 interpolation bytes: per channel x1, x2, y1, y2
    for (let c = 0; c < CHANNELS; c++) {
      const i = c * 4;
      const o = k * CHANNELS * 4 + c * 4;
      track.curves[o] = key.interpolation[i] / 127;
      track.curves[o + 1] = key.interpolation[i + 2] / 127;
      track.curves[o + 2] = key.interpolation[i + 1] / 127;
      track.curves[o + 3] = key.interpolation[i + 3] / 127;
    }
  });
  return track;
}

/** The camera's keyed values at `frame` (fractional), MMD's space. */
export interface VmdCameraState {
  target: vec3;
  distance: number;
  angles: vec3;
  fov: number;
}

/**
 * The camera at `frame`. Keys one frame apart are a cut: the earlier holds until the later, so
 * a frame drawn between them never shows the camera halfway across the cut.
 */
export function sampleVmdCamera(track: VmdCameraTrack, frame: number, out: VmdCameraState): void {
  const { frames } = track;
  let b = 0;
  while (b < frames.length && frames[b] <= frame) b++;
  const hold = (k: number) => {
    out.target[0] = track.targets[k * 3];
    out.target[1] = track.targets[k * 3 + 1];
    out.target[2] = track.targets[k * 3 + 2];
    out.angles[0] = track.angles[k * 3];
    out.angles[1] = track.angles[k * 3 + 1];
    out.angles[2] = track.angles[k * 3 + 2];
    out.distance = track.distances[k];
    out.fov = track.fovs[k];
  };
  if (b === 0) return hold(0);
  if (b === frames.length) return hold(frames.length - 1);
  const a = b - 1;
  if (frames[b] - frames[a] <= 1) return hold(a);
  const x = (frame - frames[a]) / (frames[b] - frames[a]);
  const eased = (channel: number) => {
    const c = b * CHANNELS * 4 + channel * 4;
    const curves = track.curves;
    return mmdBezier(curves[c], curves[c + 1], curves[c + 2], curves[c + 3], x);
  };
  const lerp = (from: number, to: number, t: number) => from + (to - from) * t;
  for (let axis = 0; axis < 3; axis++) {
    out.target[axis] = lerp(track.targets[a * 3 + axis], track.targets[b * 3 + axis], eased(axis));
  }
  const turn = eased(ANGLES);
  for (let axis = 0; axis < 3; axis++) {
    out.angles[axis] = lerp(track.angles[a * 3 + axis], track.angles[b * 3 + axis], turn);
  }
  out.distance = lerp(track.distances[a], track.distances[b], eased(DISTANCE));
  out.fov = lerp(track.fovs[a], track.fovs[b], eased(FOV));
}

const orientation = mat4.create();
const eye = vec3.create();
const forward = vec3.create();
const up = vec3.create();

/**
 * The camera's pose in a target model's space (glTF: right-handed, +y up, metres): MMD's z
 * mirrored, its units scaled by `unit` (metres per MMD unit, the motion's scale on the same
 * model, so the camera frames the character as it framed the model the motion was made on).
 *
 * The camera orbits its target point: turned by its angles (yaw, then pitch, then roll, each
 * the opposite way of the stored angle), it sits `distance` along its own z from the point and
 * looks at it.
 */
export function mmdCameraPose(camera: VmdCameraState, unit: number, out: CameraPose): CameraPose {
  mat4.identity(orientation);
  mat4.rotateY(orientation, orientation, -camera.angles[1]);
  mat4.rotateX(orientation, orientation, -camera.angles[0]);
  mat4.rotateZ(orientation, orientation, -camera.angles[2]);
  vec3.transformMat4(eye, [0, 0, camera.distance], orientation);
  vec3.transformMat4(forward, [0, 0, 1], orientation);
  vec3.transformMat4(up, [0, 1, 0], orientation);
  vec3.add(eye, eye, camera.target);
  // Into the model's space: z mirrored, MMD units to metres
  vec3.set(out.position, eye[0] * unit, eye[1] * unit, -eye[2] * unit);
  forward[2] = -forward[2];
  up[2] = -up[2];
  lookRotation(out.rotation, forward, up);
  out.fov = camera.fov;
  return out;
}

/** The track as a sampler of seconds, in the target model's space (`mmdCameraPose`). */
export function mmdCameraSampler(track: VmdCameraTrack, unit: number): CameraSampler {
  const sampled: VmdCameraState = {
    target: vec3.create(),
    distance: 0,
    angles: vec3.create(),
    fov: 0,
  };
  return (time, out) => {
    sampleVmdCamera(track, time * VMD_FRAME_RATE, sampled);
    mmdCameraPose(sampled, unit, out);
  };
}
