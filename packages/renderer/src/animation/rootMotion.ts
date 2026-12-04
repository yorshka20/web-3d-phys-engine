import { quat, vec3 } from 'gl-matrix';
import type { GLTFModel } from '../assets/GltfModel';
import { unityToModelSpace } from '../assets/humanoid/binding';
import { sampleHumanoidMotion, type GLTFHumanoidClip } from '../assets/humanoid/clip';
import type { HumanoidRoot } from '../assets/humanoid/humanoid';
import type { AnimContribution } from './program';

const from: HumanoidRoot = { translation: vec3.create(), rotation: quat.create() };
const to: HumanoidRoot = { translation: vec3.create(), rotation: quat.create() };
const step: HumanoidRoot = { translation: vec3.create(), rotation: quat.create() };
const wrap: HumanoidRoot = { translation: vec3.create(), rotation: quat.create() };
const sum = vec3.create();

/**
 * How far the frame's clips moved the character over the last advance (AnimContribution's
 * `previous` → `time`), the way Mecanim blends root motion: each humanoid clip's motion delta
 * by its weight, translations averaged and rotations slerped in, over the humanoid weight —
 * the domain the body is blended in, so a generic clip moves nothing and dilutes nothing.
 *
 * The delta is a transform of the character's own frame where it stood before the advance, in
 * the model's space and units (the clips' normalized units × the Avatar's human scale). Zero
 * for a model without an Avatar or a frame without humanoid clips.
 */
export function rootMotionOf(
  model: GLTFModel,
  contributions: readonly AnimContribution[],
  out: HumanoidRoot,
): HumanoidRoot {
  vec3.set(sum, 0, 0, 0);
  quat.identity(out.rotation);
  const rig = model.humanoid?.rig;
  let total = 0;
  if (rig) {
    for (const contribution of contributions) {
      const clip = contribution.clip.humanoid;
      if (!clip) continue;
      total += contribution.weight;
      motionDelta(clip, contribution.previous, contribution.time, contribution.clip.duration);
      vec3.scaleAndAdd(sum, sum, step.translation, contribution.weight);
      quat.slerp(out.rotation, out.rotation, step.rotation, contribution.weight / total);
    }
  }
  if (total > 0) vec3.scale(out.translation, sum, rig!.scale / total);
  else vec3.set(out.translation, 0, 0, 0);
  return unityToModelSpace(out);
}

// `step` = motion(previous)⁻¹ · motion(time); across the clip's end once when time < previous
// (only a looping clip goes back)
function motionDelta(clip: GLTFHumanoidClip, previous: number, time: number, end: number): void {
  if (!clip.motion || previous === time) {
    vec3.set(step.translation, 0, 0, 0);
    quat.identity(step.rotation);
    return;
  }
  if (time >= previous) {
    sampleHumanoidMotion(clip, previous, from);
    sampleHumanoidMotion(clip, time, to);
    relative(step, from, to);
    return;
  }
  sampleHumanoidMotion(clip, previous, from);
  sampleHumanoidMotion(clip, end, to);
  relative(wrap, from, to);
  sampleHumanoidMotion(clip, 0, from);
  sampleHumanoidMotion(clip, time, to);
  relative(step, from, to);
  // step = wrap · step
  vec3.transformQuat(step.translation, step.translation, wrap.rotation);
  vec3.add(step.translation, step.translation, wrap.translation);
  quat.multiply(step.rotation, wrap.rotation, step.rotation);
}

// out = a⁻¹ · b
function relative(out: HumanoidRoot, a: HumanoidRoot, b: HumanoidRoot): void {
  quat.conjugate(out.rotation, a.rotation);
  vec3.subtract(out.translation, b.translation, a.translation);
  vec3.transformQuat(out.translation, out.translation, out.rotation);
  quat.multiply(out.rotation, out.rotation, b.rotation);
}
