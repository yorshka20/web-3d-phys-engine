import type { GLTFAnimation } from '../assets/GltfModel';
import { CONTACT_BAND, footPathsOf } from './feet';

/**
 * When a jump's start leaves the ground: the first moment both feet are above the ground the
 * clip stands on at its start (the lower foot then), past the contact band. Seconds into the
 * clip; undefined for a clip that is not humanoid, keys no feet, or never lifts both.
 */
export function takeoffTimeOf(clip: GLTFAnimation): number | undefined {
  const paths = footPathsOf(clip);
  if (!paths) return undefined;
  const { dt, feet } = paths;
  const ground = Math.min(feet[0][0][1], feet[1][0][1]);
  for (let f = 1; f < feet[0].length; f++) {
    if (feet.every((at) => at[f][1] - ground > CONTACT_BAND)) return f * dt;
  }
  return undefined;
}
