import type { GLTFAnimationSampler } from './GltfModel';
import { sampleGLTFSampler } from './gltfAnimations';

/**
 * A clip's object curves (scripts/hgrp/clip-glb.mjs writeObjectExtras): what a Unity clip drives
 * besides transforms. `activation` switches a mesh node's object on and off
 * (GameObject.m_IsActive: active while the value is above 0.5; pelica's notebook is put away
 * in the Relax states this way), `blendShapes` sets one morph target weight of a mesh node
 * (0..1). The converter resolves every curve to the mesh nodes it acts on, by node path below
 * the scene root — the key a clip is joined onto a model by.
 */
export interface GLTFClipActivation {
  node: number;
  sampler: GLTFAnimationSampler;
}

export interface GLTFClipBlendShape {
  node: number;
  target: number;
  sampler: GLTFAnimationSampler;
}

export interface GLTFClipObjects {
  activation: GLTFClipActivation[];
  blendShapes: GLTFClipBlendShape[];
}

interface ObjectExtrasJson {
  HGRP_activation?: { node: string; sampler: number }[];
  HGRP_blendShapes?: { node: string; target: number; sampler: number }[];
}

/**
 * Read the object curves of an animation; `nodeAt` resolves a node path on the model the clip
 * plays on. A curve on a node the model lacks belongs to another rig and is dropped, like a
 * channel; the count is returned.
 */
export function readClipObjectExtras(
  extras: unknown,
  samplers: readonly GLTFAnimationSampler[],
  nodeAt: (path: string) => number | undefined,
): { objects: GLTFClipObjects; dropped: number } {
  const json = (extras ?? {}) as ObjectExtrasJson;
  let dropped = 0;
  const resolve = <T extends { node: string; sampler: number }>(entry: T) => {
    const node = nodeAt(entry.node);
    const sampler = samplers[entry.sampler];
    if (!sampler) {
      throw new Error(`clip object curve on ${entry.node} names missing sampler ${entry.sampler}`);
    }
    if (node === undefined) dropped++;
    return node === undefined ? undefined : { node, sampler };
  };
  const activation = (json.HGRP_activation ?? []).flatMap((entry) => {
    const resolved = resolve(entry);
    return resolved ? [resolved] : [];
  });
  const blendShapes = (json.HGRP_blendShapes ?? []).flatMap((entry) => {
    const resolved = resolve(entry);
    return resolved ? [{ ...resolved, target: entry.target }] : [];
  });
  return { objects: { activation, blendShapes }, dropped };
}

const scratch = new Float32Array(1);

/**
 * Apply a clip's object curves at `time`: `active` (one flag per node) cleared where an
 * activation curve reads 0, and `weightsOf(node)` — the posed morph weights of the instances of
 * that node — set where a blend shape curve drives a target.
 */
export function applyClipObjects(
  objects: GLTFClipObjects,
  time: number,
  active: Uint8Array,
  weightsOf: (node: number) => readonly (Float32Array | undefined)[],
): void {
  for (const curve of objects.activation) {
    sampleGLTFSampler(curve.sampler, time, 1, false, scratch, 0);
    if (scratch[0] <= 0.5) active[curve.node] = 0;
  }
  for (const curve of objects.blendShapes) {
    sampleGLTFSampler(curve.sampler, time, 1, false, scratch, 0);
    for (const weights of weightsOf(curve.node)) {
      if (weights && curve.target < weights.length) weights[curve.target] = scratch[0];
    }
  }
}
