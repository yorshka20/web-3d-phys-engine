import { quat, vec3 } from 'gl-matrix';
import type { GLTFAnimationSampler } from '../GltfModel';
import { sampleGLTFSampler } from '../gltfAnimations';
import {
  HUMANOID_GOALS,
  MUSCLE_COUNT,
  MUSCLES,
  type HumanoidGoal,
  type HumanoidRoot,
} from './humanoid';

/**
 * A humanoid clip as it ships in a clip glb (docs/hgrp-humanoid-animation.md §4): the body is
 * not baked into node channels but carried as muscle, root and goal curves — ordinary
 * animation samplers no channel targets, referenced by index from the animation's
 * `extras.HGRP_humanoid`. A viewer that ignores the extras still plays the secondary bones'
 * channels; the engine solves the body against the character it plays on, which is what makes
 * one clip file play on every character with an Avatar.
 */
export interface GLTFHumanoidClip {
  /** The Avatar the muscle values were authored against; informational, any Avatar plays it. */
  avatar: string;
  sampleRate: number;
  /** Unity's ClipMuscleConstant flags (loopTime, keepOriginalPositionY, …), verbatim. */
  settings: Record<string, unknown>;
  /** The body transform, normalized: translation is multiplied by the target rig's scale. */
  root?: { translation: GLTFAnimationSampler; rotation: GLTFAnimationSampler };
  /**
   * The root motion Unity derived from the body transform per `settings`, normalized like the
   * root: where the character itself stands. The body is posed relative to it; absent, the
   * clip does not move the character.
   */
  motion?: { translation: GLTFAnimationSampler; rotation: GLTFAnimationSampler };
  goals: Partial<
    Record<HumanoidGoal, { translation: GLTFAnimationSampler; rotation: GLTFAnimationSampler }>
  >;
  /** Per MUSCLES index; undefined for a muscle the clip does not key (the default pose applies). */
  muscles: (GLTFAnimationSampler | undefined)[];
}

interface HumanoidExtrasJson {
  avatar: string;
  sampleRate: number;
  settings?: Record<string, unknown>;
  root?: { translation: number; rotation: number };
  motion?: { translation: number; rotation: number };
  goals?: Partial<Record<HumanoidGoal, { translation: number; rotation: number }>>;
  muscles: Record<string, number>;
}

/**
 * Read `extras.HGRP_humanoid` of an animation into sampler references. Returns undefined for an
 * animation without it; throws on one that names a sampler or muscle that does not exist.
 */
export function readHumanoidClipExtras(
  extras: unknown,
  samplers: readonly GLTFAnimationSampler[],
): GLTFHumanoidClip | undefined {
  const json = (extras as { HGRP_humanoid?: HumanoidExtrasJson } | undefined)?.HGRP_humanoid;
  if (!json) return undefined;
  const sampler = (index: number, what: string): GLTFAnimationSampler => {
    const found = samplers[index];
    if (!found)
      throw new Error(`HGRP_humanoid: ${what} names sampler ${index}, which does not exist`);
    return found;
  };
  const pair = (ref: { translation: number; rotation: number }, what: string) => ({
    translation: sampler(ref.translation, `${what} translation`),
    rotation: sampler(ref.rotation, `${what} rotation`),
  });
  const muscles: (GLTFAnimationSampler | undefined)[] = new Array(MUSCLE_COUNT).fill(undefined);
  for (const [name, index] of Object.entries(json.muscles ?? {})) {
    const m = (MUSCLES as readonly string[]).indexOf(name);
    if (m < 0) throw new Error(`HGRP_humanoid: unknown muscle ${name}`);
    muscles[m] = sampler(index, `muscle ${name}`);
  }
  const goals: GLTFHumanoidClip['goals'] = {};
  for (const goal of HUMANOID_GOALS) {
    const ref = json.goals?.[goal];
    if (ref) goals[goal] = pair(ref, `goal ${goal}`);
  }
  return {
    avatar: json.avatar,
    sampleRate: json.sampleRate,
    settings: json.settings ?? {},
    root: json.root ? pair(json.root, 'root') : undefined,
    motion: json.motion ? pair(json.motion, 'motion') : undefined,
    goals,
    muscles,
  };
}

const scratchScalar = new Float32Array(1);
const scratchVec3 = new Float32Array(3);
const scratchQuat = new Float32Array(4);
const scratchMotion: HumanoidRoot = { translation: vec3.create(), rotation: quat.create() };

/**
 * The solver's inputs at `time`: the 55 muscle values and the body transform, each curve the
 * clip does not key taken from `defaults` — the character's own default pose, which is what
 * Unity's Animator leaves in place for a curve a clip lacks.
 */
export function sampleHumanoidClip(
  clip: GLTFHumanoidClip,
  time: number,
  defaults: { muscles: ArrayLike<number>; root: HumanoidRoot },
  musclesOut: Float64Array,
  rootOut: HumanoidRoot,
): void {
  for (let m = 0; m < MUSCLE_COUNT; m++) {
    const sampler = clip.muscles[m];
    if (sampler) {
      sampleGLTFSampler(sampler, time, 1, false, scratchScalar, 0);
      musclesOut[m] = scratchScalar[0];
    } else {
      musclesOut[m] = defaults.muscles[m];
    }
  }
  sampleHumanoidRoot(clip, time, defaults.root, rootOut);
}

/**
 * The body transform at `time` as the character wears it: relative to the clip's root motion
 * (Unity poses the body in the frame of the motion, which moves the character instead). From
 * `defaultRoot` when the clip keys no body transform.
 */
export function sampleHumanoidRoot(
  clip: GLTFHumanoidClip,
  time: number,
  defaultRoot: HumanoidRoot,
  rootOut: HumanoidRoot,
): void {
  if (!clip.root) {
    vec3.copy(rootOut.translation, defaultRoot.translation);
    quat.copy(rootOut.rotation, defaultRoot.rotation);
    return;
  }
  sampleGLTFSampler(clip.root.translation, time, 3, false, scratchVec3, 0);
  sampleGLTFSampler(clip.root.rotation, time, 4, true, scratchQuat, 0);
  vec3.set(rootOut.translation, scratchVec3[0], scratchVec3[1], scratchVec3[2]);
  quat.set(rootOut.rotation, scratchQuat[0], scratchQuat[1], scratchQuat[2], scratchQuat[3]);
  if (!clip.motion) return;
  sampleHumanoidMotion(clip, time, scratchMotion);
  // body = motion⁻¹ · root
  quat.invert(scratchMotion.rotation, scratchMotion.rotation);
  vec3.subtract(rootOut.translation, rootOut.translation, scratchMotion.translation);
  vec3.transformQuat(rootOut.translation, rootOut.translation, scratchMotion.rotation);
  quat.multiply(rootOut.rotation, scratchMotion.rotation, rootOut.rotation);
}

/** The clip's root motion at `time`, Unity space, normalized; identity for a clip without. */
export function sampleHumanoidMotion(
  clip: GLTFHumanoidClip,
  time: number,
  out: HumanoidRoot,
): void {
  if (!clip.motion) {
    vec3.set(out.translation, 0, 0, 0);
    quat.identity(out.rotation);
    return;
  }
  sampleGLTFSampler(clip.motion.translation, time, 3, false, scratchVec3, 0);
  sampleGLTFSampler(clip.motion.rotation, time, 4, true, scratchQuat, 0);
  vec3.set(out.translation, scratchVec3[0], scratchVec3[1], scratchVec3[2]);
  quat.set(out.rotation, scratchQuat[0], scratchQuat[1], scratchQuat[2], scratchQuat[3]);
  quat.normalize(out.rotation, out.rotation);
}
