import { quat } from 'gl-matrix';
import { copyAt } from '../math';
import type { AnimationSampler } from './types';

// ---- sampling ---------------------------------------------------------------------------------

const scratchQuatA = quat.create();
const scratchQuatB = quat.create();
const scratchQuatOut = quat.create();

/**
 * Write one interpolated keyframe value of `sampler` at `time` into `out` at `outOffset`
 * (`stride` floats). Quaternions slerp; the rest lerp. CUBICSPLINE output packs
 * (inTangent, value, outTangent) per key. Outside the key range the nearest key holds.
 */
export function sampleAnimationSampler(
  sampler: AnimationSampler,
  time: number,
  stride: number,
  isQuaternion: boolean,
  out: Float32Array,
  outOffset: number,
): void {
  const { input, output, interpolation } = sampler;
  const keyCount = input.length;
  if (keyCount === 0) {
    return;
  }

  const valueStride = interpolation === 'CUBICSPLINE' ? stride * 3 : stride;
  const valueOffset = interpolation === 'CUBICSPLINE' ? stride : 0;

  if (keyCount === 1 || time <= input[0]) {
    copyAt(out, outOffset, output, valueOffset, stride);
    return;
  }
  if (time >= input[keyCount - 1]) {
    const base = (keyCount - 1) * valueStride + valueOffset;
    copyAt(out, outOffset, output, base, stride);
    return;
  }

  const next = findKeyframe(input, time);
  const prev = next - 1;
  const span = input[next] - input[prev];
  const t = span > 0 ? (time - input[prev]) / span : 0;

  const a = prev * valueStride + valueOffset;
  const b = next * valueStride + valueOffset;

  if (interpolation === 'STEP') {
    copyAt(out, outOffset, output, a, stride);
    return;
  }

  if (interpolation === 'CUBICSPLINE') {
    cubicSpline(output, prev, next, valueStride, stride, span, t, out, outOffset);
  } else if (isQuaternion) {
    quat.set(scratchQuatA, output[a], output[a + 1], output[a + 2], output[a + 3]);
    quat.set(scratchQuatB, output[b], output[b + 1], output[b + 2], output[b + 3]);
    quat.slerp(scratchQuatOut, scratchQuatA, scratchQuatB, t);
    out.set(scratchQuatOut, outOffset);
  } else {
    for (let i = 0; i < stride; i++) {
      out[outOffset + i] = output[a + i] + (output[b + i] - output[a + i]) * t;
    }
  }

  if (isQuaternion) {
    normalizeQuaternion(out, outOffset);
  }
}

/** Index of the first keyframe strictly after `time`; callers guarantee one exists. */
function findKeyframe(input: Float32Array, time: number): number {
  let low = 0;
  let high = input.length - 1;
  while (low < high) {
    const mid = (low + high) >> 1;
    if (input[mid] <= time) {
      low = mid + 1;
    } else {
      high = mid;
    }
  }
  return low;
}

function cubicSpline(
  output: Float32Array,
  prev: number,
  next: number,
  valueStride: number,
  stride: number,
  span: number,
  t: number,
  out: Float32Array,
  outOffset: number,
): void {
  const t2 = t * t;
  const t3 = t2 * t;
  const h00 = 2 * t3 - 3 * t2 + 1;
  const h10 = t3 - 2 * t2 + t;
  const h01 = -2 * t3 + 3 * t2;
  const h11 = t3 - t2;

  const prevValue = prev * valueStride + stride;
  const prevOutTangent = prev * valueStride + stride * 2;
  const nextInTangent = next * valueStride;
  const nextValue = next * valueStride + stride;

  for (let i = 0; i < stride; i++) {
    out[outOffset + i] =
      h00 * output[prevValue + i] +
      h10 * span * output[prevOutTangent + i] +
      h01 * output[nextValue + i] +
      h11 * span * output[nextInTangent + i];
  }
}

function normalizeQuaternion(out: Float32Array, offset: number): void {
  const x = out[offset];
  const y = out[offset + 1];
  const z = out[offset + 2];
  const w = out[offset + 3];
  // Not Math.hypot: V8 allocates its argument list
  const length = Math.sqrt(x * x + y * y + z * z + w * w);
  if (length > 0) {
    out[offset] = x / length;
    out[offset + 1] = y / length;
    out[offset + 2] = z / length;
    out[offset + 3] = w / length;
  }
}
