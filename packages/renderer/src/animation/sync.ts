import { clipTimeAt } from '../assets/clipPose';
import type { GLTFAnimation } from '../assets/GltfModel';

/**
 * Where a clip stands at a phase of its cycle: the time at which its phase curve (the
 * Animator parameter hashed `curve`) reaches the phase, or the phase's share of its length
 * where it carries no such curve. A looping clip takes the phase's fraction, a one-shot one
 * holds at the ends.
 *
 * The curve is read as the ramp it is keyed as — non-decreasing from 0 to 1 over the clip — and
 * inverted on its keys: the first time it reaches the value.
 */
export function clipTimeAtPhase(
  clip: GLTFAnimation,
  curve: number,
  phase: number,
  loop: boolean,
): number {
  const p = loop ? phase - Math.floor(phase) : Math.min(Math.max(phase, 0), 1);
  const parameter = clip.parameters.find((candidate) => candidate.hash === curve);
  if (!parameter) return clipTimeAt(clip, p * clip.duration, false);
  const { input, output, interpolation } = parameter.sampler;
  if (interpolation === 'CUBICSPLINE') {
    throw new Error(`clip ${clip.name}: a phase curve must be keyed linearly or in steps`);
  }
  const last = input.length - 1;
  if (!(p > output[0])) return input[0];
  if (p >= output[last]) return input[last];
  let lo = 0;
  let hi = last;
  // Smallest key index whose value reaches p: output[lo] < p <= output[hi]
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (output[mid] < p) lo = mid;
    else hi = mid;
  }
  if (interpolation === 'STEP') return input[hi];
  return input[lo] + ((p - output[lo]) / (output[hi] - output[lo])) * (input[hi] - input[lo]);
}

/**
 * The first time a one-shot clip's phase curve passes `phase` while it rises: where a clip
 * that steps through its cycle from some point — a start, a stop — reaches a phase. Such a
 * curve is a sawtooth (it wraps from 1 back to 0 at each new cycle) that may end on a plateau,
 * which passes no phase. Undefined when the clip never reaches the phase, or carries no such
 * curve.
 */
export function firstTimeAtPhase(
  clip: GLTFAnimation,
  curve: number,
  phase: number,
): number | undefined {
  const parameter = clip.parameters.find((candidate) => candidate.hash === curve);
  if (!parameter) return undefined;
  const { input, output, interpolation } = parameter.sampler;
  if (interpolation === 'CUBICSPLINE') {
    throw new Error(`clip ${clip.name}: a phase curve must be keyed linearly or in steps`);
  }
  const p = phase - Math.floor(phase);
  for (let k = 0; k + 1 < input.length; k++) {
    const a = output[k];
    // A wrap between two keys still passes the phases from a up through 1 ≡ 0 to the next key
    const b = output[k + 1] < a - 0.5 ? output[k + 1] + 1 : output[k + 1];
    const at = p >= a ? p : p + 1;
    if (!(b > a) || at > b) continue;
    if (interpolation === 'STEP') return input[k + 1];
    return input[k] + ((at - a) / (b - a)) * (input[k + 1] - input[k]);
  }
  return undefined;
}
