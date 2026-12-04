import { quat, vec3 } from 'gl-matrix';
import type { GLTFAnimation } from '../assets/GltfModel';
import { sampleGLTFSampler } from '../assets/gltfAnimations';
import { sampleHumanoidRoot } from '../assets/humanoid/clip';
import type { HumanoidRoot } from '../assets/humanoid/humanoid';

// A foot is on the ground within this height of where it stands, in the Avatar's normalized
// units (≈ m). The gait speeds measured with it are flat across 1–5 cm on the body-type gait
// cycles: a planted foot sits still in height, a swinging one leaves the band in a frame.
export const CONTACT_BAND = 0.02;

export interface FootPaths {
  // Seconds between samples, one per frame of the clip's sample rate
  dt: number;
  // Left then right: each foot's position at every sample, from time 0 to the clip's end
  feet: [vec3[], vec3[]];
}

const paths = new WeakMap<GLTFAnimation, FootPaths | undefined>();

/**
 * Where a humanoid clip puts the feet over its length: the foot IK goals placed by the body
 * transform (`RootT`, `RootQ`) in the frame of the clip's root motion, where the feet are
 * drawn on a character that does not move. Undefined for a clip that is not humanoid or keys
 * no body transform or feet.
 */
export function footPathsOf(clip: GLTFAnimation): FootPaths | undefined {
  if (paths.has(clip)) return paths.get(clip);
  const sampled = sample(clip);
  paths.set(clip, sampled);
  return sampled;
}

function sample(clip: GLTFAnimation): FootPaths | undefined {
  const humanoid = clip.humanoid;
  const root = humanoid?.root;
  const goals = [humanoid?.goals.LeftFoot, humanoid?.goals.RightFoot];
  if (!humanoid || !root || !goals[0] || !goals[1] || !(clip.duration > 0)) return undefined;
  const frames = Math.max(Math.round(clip.duration * humanoid.sampleRate), 2);
  const dt = clip.duration / frames;
  const body: HumanoidRoot = { translation: vec3.create(), rotation: quat.create() };
  const goal = new Float32Array(3);
  const feet = goals.map((foot) =>
    Array.from({ length: frames + 1 }, (_, f) => {
      const time = f * dt;
      sampleHumanoidRoot(humanoid, time, body, body);
      sampleGLTFSampler(foot!.translation, time, 3, false, goal, 0);
      const p = vec3.transformQuat(vec3.create(), goal, body.rotation);
      return vec3.add(p, p, body.translation);
    }),
  ) as [vec3[], vec3[]];
  return { dt, feet };
}
