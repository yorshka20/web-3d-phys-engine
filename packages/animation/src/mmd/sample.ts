import { quat } from 'gl-matrix';
import type { VmdBoneTrack, VmdIkTrack, VmdMorphTrack } from './vmd';
import { VMD_CHANNEL_ROTATION } from './vmd';

/**
 * The eased progress of an MMD keyframe segment: the curve from (0, 0) to (1, 1) through the
 * control points (x1, y1), (x2, y2) is solved for the parameter whose x is `x`, and its y is
 * returned. Newton steps, falling back to bisection where the slope flattens.
 */
export function mmdBezier(x1: number, y1: number, x2: number, y2: number, x: number): number {
  if (x <= 0) return 0;
  if (x >= 1) return 1;
  if (x1 === y1 && x2 === y2) return x;
  let t = x;
  for (let i = 0; i < 8; i++) {
    const error = cubic(x1, x2, t) - x;
    if (Math.abs(error) < 1e-6) return cubic(y1, y2, t);
    const slope = cubicSlope(x1, x2, t);
    if (Math.abs(slope) < 1e-6) break;
    t -= error / slope;
  }
  let lo = 0;
  let hi = 1;
  t = x;
  for (let i = 0; i < 32; i++) {
    const value = cubic(x1, x2, t);
    if (Math.abs(value - x) < 1e-7) break;
    if (value < x) lo = t;
    else hi = t;
    t = (lo + hi) / 2;
  }
  return cubic(y1, y2, t);
}

// One coordinate of the Bézier with end points 0 and 1
function cubic(p1: number, p2: number, t: number): number {
  const s = 1 - t;
  return 3 * s * s * t * p1 + 3 * s * t * t * p2 + t * t * t;
}

function cubicSlope(p1: number, p2: number, t: number): number {
  const s = 1 - t;
  return 3 * s * s * p1 + 6 * s * t * (p2 - p1) + 3 * t * t * (1 - p2);
}

// The segment [key - 1, key] holding `frame`; 0 before the first key, keys length past the last
function segmentEnd(frames: Float32Array, frame: number): number {
  let lo = 0;
  let hi = frames.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (frames[mid] <= frame) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

const rotationA = quat.create();
const rotationB = quat.create();

/**
 * A bone track at `frame` (fractional): translation into `translation`, rotation (xyzw) into
 * `rotation`. Outside the keyed range the nearest key holds.
 */
export function sampleVmdBone(
  track: VmdBoneTrack,
  frame: number,
  translation: Float32Array | number[],
  rotation: quat,
): void {
  const { frames, translations, rotations, curves } = track;
  const end = segmentEnd(frames, frame);
  if (end === 0 || end === frames.length) {
    const key = end === 0 ? 0 : frames.length - 1;
    translation[0] = translations[key * 3];
    translation[1] = translations[key * 3 + 1];
    translation[2] = translations[key * 3 + 2];
    quat.set(
      rotation,
      rotations[key * 4],
      rotations[key * 4 + 1],
      rotations[key * 4 + 2],
      rotations[key * 4 + 3],
    );
    return;
  }
  const a = end - 1;
  const b = end;
  const x = (frame - frames[a]) / (frames[b] - frames[a]);
  const curve = b * 16;
  for (let axis = 0; axis < 3; axis++) {
    const c = curve + axis * 4;
    const y = mmdBezier(curves[c], curves[c + 1], curves[c + 2], curves[c + 3], x);
    const from = translations[a * 3 + axis];
    translation[axis] = from + (translations[b * 3 + axis] - from) * y;
  }
  const c = curve + VMD_CHANNEL_ROTATION * 4;
  const y = mmdBezier(curves[c], curves[c + 1], curves[c + 2], curves[c + 3], x);
  quat.set(
    rotationA,
    rotations[a * 4],
    rotations[a * 4 + 1],
    rotations[a * 4 + 2],
    rotations[a * 4 + 3],
  );
  quat.set(
    rotationB,
    rotations[b * 4],
    rotations[b * 4 + 1],
    rotations[b * 4 + 2],
    rotations[b * 4 + 3],
  );
  quat.slerp(rotation, rotationA, rotationB, y);
}

/** A morph track's weight at `frame`, linear between keys. */
export function sampleVmdMorph(track: VmdMorphTrack, frame: number): number {
  const { frames, weights } = track;
  const end = segmentEnd(frames, frame);
  if (end === 0) return weights[0];
  if (end === frames.length) return weights[frames.length - 1];
  const t = (frame - frames[end - 1]) / (frames[end] - frames[end - 1]);
  return weights[end - 1] + (weights[end] - weights[end - 1]) * t;
}

/** Whether an IK is on at `frame`; on before its first key. */
export function sampleVmdIk(track: VmdIkTrack, frame: number): boolean {
  const end = segmentEnd(track.frames, frame);
  return end === 0 ? true : track.enabled[end - 1] === 1;
}
