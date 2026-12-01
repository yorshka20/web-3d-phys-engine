import { quat } from 'gl-matrix';
import type { GLTFAnimationSampler, GLTFModel } from '../GltfModel';
import { sampleGLTFSampler } from '../gltfAnimations';

/**
 * The game's facial layer (kb learnings animation-pipeline「脸部层数据：格式与求值规则」): face
 * bones driven by controller (ctrl) weights. A ctrl is a set of per-bone offsets from the rig's
 * rest pose; a face pose is the rest pose plus the weighted sum of the active ctrls' offsets —
 * position and scale add, the rotation adds in Euler space and is composed X first. The weights
 * come from the character's resting emotion, the face clip that accompanies the playing body
 * clip, and the auto-blink.
 */

export type FacialRegion = 'eyeR' | 'eyeL' | 'browR' | 'browL' | 'mouth' | 'other' | 'shader';

// facial.json, written by the converter beside the model (scripts/hgrp/facial.mjs)
interface FacialJson {
  rig: string;
  disableBlink: boolean;
  bones: { node: string; t: number[]; e: number[]; s: number[] }[];
  ctrls: Record<
    string,
    {
      region: FacialRegion;
      bones: number[][];
      blendShapes?: { target: string; maxWeight: number }[];
    }
  >;
  emotion: {
    name: string;
    pose: Record<string, number>;
    blink?: {
      interval: number;
      intervalRandomRange: number;
      speed: number;
      duration: number;
      sampleRate: number;
      curves: Record<string, number[]>;
    };
  };
}

export interface FacialBlink {
  interval: number; // seconds between blinks
  intervalRandomRange: number; // ± seconds of jitter on the interval
  speed: number; // playback rate of the blink clip
  duration: number;
  sampleRate: number;
  curves: { ctrl: number; values: Float32Array }[];
}

export interface FacialRig {
  name: string;
  disableBlink: boolean;
  nodes: Int32Array; // face bone -> model node index
  rest: Float32Array; // 9 per bone: translation, Euler XYZ degrees, scale (glb frame)
  restInverse: Float32Array; // 4 per bone: inverse of the rest rotation
  ctrlNames: readonly string[];
  ctrlIndex: ReadonlyMap<string, number>;
  ctrlRegion: readonly FacialRegion[];
  // Per ctrl: the bones it moves and 9 offsets per bone (translation, Euler, scale)
  ctrlBones: Int32Array[];
  ctrlOffsets: Float32Array[];
  // The morph targets the ctrls drive, resolved to the model's mesh instances (a target name
  // may live on several meshes: pelica's two brows carry the same four)
  blendShapes: FacialBlendShape[];
  emotion: string;
  pose: Float32Array; // resting emotion's weight per ctrl
  blink?: FacialBlink;
}

export interface FacialBlendShape {
  ctrl: number;
  instance: number; // GLTFModel.instances index
  target: number; // morph target index on that instance's mesh
  maxWeight: number;
}

/** A face clip as it ships in a body clip's glb (`extras.HGRP_facial`). */
export interface GLTFFacialClip {
  clip: string;
  duration: number;
  additive: boolean;
  override: boolean;
  pauseAutoBlink: boolean;
  curves: { ctrl: string; sampler: GLTFAnimationSampler }[];
}

interface FacialExtrasJson {
  clip: string;
  duration: number;
  additive?: boolean;
  override?: boolean;
  pauseAutoBlink?: boolean;
  curves: Record<string, number>;
}

/** Read `extras.HGRP_facial` of an animation; undefined for a clip without a face clip. */
export function readFacialClipExtras(
  extras: unknown,
  samplers: readonly GLTFAnimationSampler[],
): GLTFFacialClip | undefined {
  const json = (extras as { HGRP_facial?: FacialExtrasJson } | undefined)?.HGRP_facial;
  if (!json) return undefined;
  return {
    clip: json.clip,
    duration: json.duration,
    additive: Boolean(json.additive),
    override: Boolean(json.override),
    pauseAutoBlink: Boolean(json.pauseAutoBlink),
    curves: Object.entries(json.curves).map(([ctrl, index]) => {
      const sampler = samplers[index];
      if (!sampler)
        throw new Error(`HGRP_facial: ${ctrl} names sampler ${index}, which does not exist`);
      return { ctrl, sampler };
    }),
  };
}

const AXES: readonly [number, number, number][] = [
  [1, 0, 0],
  [0, 1, 0],
  [0, 0, 1],
];
const axisScratch = quat.create();

// Euler XYZ in degrees, X applied first: q = qZ · qY · qX
function eulerXYZ(out: quat, x: number, y: number, z: number): quat {
  quat.setAxisAngle(out, AXES[2], (z * Math.PI) / 180);
  quat.multiply(out, out, quat.setAxisAngle(axisScratch, AXES[1], (y * Math.PI) / 180));
  quat.multiply(out, out, quat.setAxisAngle(axisScratch, AXES[0], (x * Math.PI) / 180));
  return out;
}

/**
 * Bind the converter's facial.json to the model's node hierarchy (by node name) and keep it on
 * the model. Throws when a face bone is not a node of the model — the converter checks it, so a
 * mismatch means facial.json is not from this model's conversion.
 */
export function attachFacialRig(model: GLTFModel, facialJson: unknown): FacialRig {
  if (!model.nodes) throw new Error('attachFacialRig: the model carries no node hierarchy');
  const json = facialJson as FacialJson;
  const nodeByName = new Map(model.nodes.map((node, i) => [node.name, i]));
  const boneCount = json.bones.length;
  const nodes = new Int32Array(boneCount);
  const rest = new Float32Array(boneCount * 9);
  const restInverse = new Float32Array(boneCount * 4);
  const q = quat.create();
  json.bones.forEach((bone, b) => {
    const node = nodeByName.get(bone.node);
    if (node === undefined) throw new Error(`attachFacialRig: no node ${bone.node} on the model`);
    nodes[b] = node;
    rest.set([...bone.t, ...bone.e, ...bone.s], b * 9);
    eulerXYZ(q, bone.e[0], bone.e[1], bone.e[2]);
    restInverse.set(quat.invert(q, q) as Float32Array, b * 4);
  });
  const ctrlNames = Object.keys(json.ctrls);
  const ctrlIndex = new Map(ctrlNames.map((name, i) => [name, i]));
  const ctrlRegion = ctrlNames.map((name) => json.ctrls[name].region);
  const ctrlBones = ctrlNames.map((name) => Int32Array.from(json.ctrls[name].bones, (o) => o[0]));
  const ctrlOffsets = ctrlNames.map((name) => {
    const rows = json.ctrls[name].bones;
    const out = new Float32Array(rows.length * 9);
    rows.forEach((row, i) => out.set(row.slice(1, 10), i * 9));
    return out;
  });
  const blendShapes: FacialBlendShape[] = [];
  ctrlNames.forEach((name, ctrl) => {
    for (const shape of json.ctrls[name].blendShapes ?? []) {
      model.instances.forEach((instance, i) => {
        const target = model.meshes[instance.meshIndex].targetNames?.indexOf(shape.target) ?? -1;
        if (target >= 0)
          blendShapes.push({ ctrl, instance: i, target, maxWeight: shape.maxWeight });
      });
    }
  });
  const pose = new Float32Array(ctrlNames.length);
  for (const [ctrl, weight] of Object.entries(json.emotion.pose)) {
    const c = ctrlIndex.get(ctrl);
    if (c !== undefined) pose[c] = weight;
  }
  const blinkJson = json.emotion.blink;
  const blink: FacialBlink | undefined = blinkJson && {
    interval: blinkJson.interval,
    intervalRandomRange: blinkJson.intervalRandomRange,
    speed: blinkJson.speed,
    duration: blinkJson.duration,
    sampleRate: blinkJson.sampleRate,
    curves: Object.entries(blinkJson.curves).flatMap(([ctrl, values]) => {
      const c = ctrlIndex.get(ctrl);
      return c === undefined ? [] : [{ ctrl: c, values: Float32Array.from(values) }];
    }),
  };
  const rig: FacialRig = {
    name: json.rig,
    disableBlink: json.disableBlink,
    nodes,
    rest,
    restInverse,
    ctrlNames,
    ctrlIndex,
    ctrlRegion,
    ctrlBones,
    ctrlOffsets,
    blendShapes,
    emotion: json.emotion.name,
    pose,
    blink,
  };
  model.facial = rig;
  return rig;
}

const sampleScratch = new Float32Array(1);

/**
 * The ctrl weights at `clipTime` of the playing body clip: the resting emotion, with the regions
 * the face clip keys replaced by its curves. A face clip is authored per region (its eye curves
 * fade `normal` out while another eye ctrl fades in), so a region it keys is entirely its own.
 * Curves for ctrls this rig lacks (a clip of another character) are skipped.
 */
export function facialClipWeights(
  rig: FacialRig,
  clip: GLTFFacialClip | undefined,
  clipTime: number,
  out: Float32Array,
): void {
  out.set(rig.pose);
  if (!clip) return;
  const keyed = new Set<FacialRegion>();
  for (const curve of clip.curves) {
    const c = rig.ctrlIndex.get(curve.ctrl);
    if (c !== undefined) keyed.add(rig.ctrlRegion[c]);
  }
  for (let c = 0; c < out.length; c++) if (keyed.has(rig.ctrlRegion[c])) out[c] = 0;
  const time = Math.min(Math.max(clipTime, 0), clip.duration);
  for (const curve of clip.curves) {
    const c = rig.ctrlIndex.get(curve.ctrl);
    if (c === undefined) continue;
    sampleGLTFSampler(curve.sampler, time, 1, false, sampleScratch, 0);
    out[c] = sampleScratch[0];
  }
}

/** Add the blink clip at `blinkTime` (seconds into the blink) on top of `weights`. */
export function addBlinkWeights(
  blink: FacialBlink,
  blinkTime: number,
  weights: Float32Array,
): void {
  const frame = Math.min(blinkTime, blink.duration) * blink.sampleRate;
  const f0 = Math.floor(frame);
  const u = frame - f0;
  for (const { ctrl, values } of blink.curves) {
    const a = values[Math.min(f0, values.length - 1)];
    const b = values[Math.min(f0 + 1, values.length - 1)];
    weights[ctrl] += a + (b - a) * u;
  }
}

const restQ = quat.create();
const faceQ = quat.create();
const animQ = quat.create();
let accum = new Float32Array(0);

/**
 * Pose the face bones from `weights`, layered on the animated pose in the local TRS buffers: a
 * bone takes the animated transform plus the face layer's departure from the rig's rest pose.
 * Body clips that hold the face at rest (most of them) end up exactly at the face pose; one
 * that animates the eyelids itself keeps its motion with the expression on top.
 */
export function applyFacialPose(
  rig: FacialRig,
  weights: Float32Array,
  translations: Float32Array,
  rotations: Float32Array,
  scales: Float32Array,
): void {
  const boneCount = rig.nodes.length;
  if (accum.length < boneCount * 9) accum = new Float32Array(boneCount * 9);
  accum.set(rig.rest.subarray(0, boneCount * 9));
  for (let c = 0; c < weights.length; c++) {
    const w = weights[c];
    if (w === 0) continue;
    const bones = rig.ctrlBones[c];
    const offsets = rig.ctrlOffsets[c];
    for (let i = 0; i < bones.length; i++) {
      const base = bones[i] * 9;
      for (let k = 0; k < 9; k++) accum[base + k] += w * offsets[i * 9 + k];
    }
  }
  for (let b = 0; b < boneCount; b++) {
    const node = rig.nodes[b];
    const a = b * 9;
    for (let k = 0; k < 3; k++) {
      translations[node * 3 + k] += accum[a + k] - rig.rest[a + k];
      const restScale = rig.rest[a + 6 + k];
      if (restScale !== 0) scales[node * 3 + k] *= accum[a + 6 + k] / restScale;
    }
    eulerXYZ(faceQ, accum[a + 3], accum[a + 4], accum[a + 5]);
    quat.set(
      restQ,
      rig.restInverse[b * 4],
      rig.restInverse[b * 4 + 1],
      rig.restInverse[b * 4 + 2],
      rig.restInverse[b * 4 + 3],
    );
    quat.set(
      animQ,
      rotations[node * 4],
      rotations[node * 4 + 1],
      rotations[node * 4 + 2],
      rotations[node * 4 + 3],
    );
    // animated · rest⁻¹ · face: the animated rotation with the face's departure from rest applied
    quat.multiply(animQ, animQ, restQ);
    quat.multiply(animQ, animQ, faceQ);
    quat.normalize(animQ, animQ);
    rotations.set(animQ as Float32Array, node * 4);
  }
}

/**
 * Adds the ctrl-driven blendshapes to the instances' morph weights, which the sampling stage
 * reset to the meshes' defaults this frame. Each ctrl contributes weight × maxWeight; ctrls
 * driving one target add up, the same linear rule as the bone offsets (an assumption: the rig
 * data does not say how Unity combines them).
 */
export function applyFacialBlendShapes(
  rig: FacialRig,
  weights: Float32Array,
  morphWeights: readonly (Float32Array | undefined)[],
): void {
  for (const shape of rig.blendShapes) {
    const w = weights[shape.ctrl];
    const target = morphWeights[shape.instance];
    if (w !== 0 && target) target[shape.target] += w * shape.maxWeight;
  }
}
