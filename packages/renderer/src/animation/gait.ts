import type { GLTFAnimation } from '../assets/GltfModel';
import { CONTACT_BAND, footPathsOf } from './feet';

const speeds = new WeakMap<GLTFAnimation, number | undefined>();

/**
 * The ground speed an in-place humanoid cycle is animated for: a planted foot does not move
 * over the ground, so in a cycle that stays in place it slides back under the body at the
 * speed the body would travel. Measured on the clip's own data — the foot IK goals placed by
 * the body transform (`RootT`, `RootQ`) in the frame of the clip's root motion, where the foot
 * is drawn on a character that does not move — as the median horizontal speed of the feet
 * over the frames they are planted. In the Avatar's normalized units per second: × the
 * playing Avatar's human scale for metres.
 *
 * Undefined for a clip that is not humanoid or keys no body transform or feet.
 */
export function stanceSpeedOf(clip: GLTFAnimation): number | undefined {
  if (speeds.has(clip)) return speeds.get(clip);
  const speed = measure(clip);
  speeds.set(clip, speed);
  return speed;
}

function measure(clip: GLTFAnimation): number | undefined {
  const paths = footPathsOf(clip);
  if (!paths) return undefined;
  const { dt, feet } = paths;
  const samples: number[] = [];
  for (const at of feet) {
    const ground = Math.min(...at.map((p) => p[1]));
    for (let f = 1; f < at.length; f++) {
      const [a, b] = [at[f - 1], at[f]];
      if (a[1] - ground > CONTACT_BAND || b[1] - ground > CONTACT_BAND) continue;
      samples.push(Math.hypot(b[0] - a[0], b[2] - a[2]) / dt);
    }
  }
  if (samples.length === 0) return undefined;
  samples.sort((x, y) => x - y);
  return samples[samples.length >> 1];
}
