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
