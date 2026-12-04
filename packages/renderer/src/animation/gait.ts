import { quat, vec3 } from 'gl-matrix';
import type { GLTFAnimation } from '../assets/GltfModel';
import { sampleGLTFSampler } from '../assets/gltfAnimations';
import { sampleHumanoidRoot } from '../assets/humanoid/clip';
import type { HumanoidRoot } from '../assets/humanoid/humanoid';

// A foot is on the ground within this height of its lowest point over the cycle, in the
// Avatar's normalized units (≈ m). The measured speed is flat across 1–5 cm on the body-type
// gait cycles: a planted foot sits still in height, a swinging one leaves the band in a frame.
const CONTACT_BAND = 0.02;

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
  const humanoid = clip.humanoid;
  const root = humanoid?.root;
  const feet = [humanoid?.goals.LeftFoot, humanoid?.goals.RightFoot];
  if (!humanoid || !root || !feet[0] || !feet[1] || !(clip.duration > 0)) return undefined;
  const frames = Math.max(Math.round(clip.duration * humanoid.sampleRate), 2);
  const dt = clip.duration / frames;
  const body: HumanoidRoot = { translation: vec3.create(), rotation: quat.create() };
  const goal = new Float32Array(3);
  const samples: number[] = [];
  for (const foot of feet) {
    const at = Array.from({ length: frames + 1 }, (_, f) => {
      const time = f * dt;
      sampleHumanoidRoot(humanoid, time, body, body);
      sampleGLTFSampler(foot!.translation, time, 3, false, goal, 0);
      const p = vec3.transformQuat(vec3.create(), goal, body.rotation);
      return vec3.add(p, p, body.translation);
    });
    const ground = Math.min(...at.map((p) => p[1]));
    for (let f = 1; f <= frames; f++) {
      const [a, b] = [at[f - 1], at[f]];
      if (a[1] - ground > CONTACT_BAND || b[1] - ground > CONTACT_BAND) continue;
      samples.push(Math.hypot(b[0] - a[0], b[2] - a[2]) / dt);
    }
  }
  if (samples.length === 0) return undefined;
  samples.sort((x, y) => x - y);
  return samples[samples.length >> 1];
}
