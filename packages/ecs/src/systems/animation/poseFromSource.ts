import type { RigNode } from '@animation/rig';
import { quat } from 'gl-matrix';

export interface LocalPose {
  translations: Float32Array;
  rotations: Float32Array;
  scales: Float32Array;
}

/** For each node of `target`, the node of `source` of the same name, or -1. */
export function nodesByName(target: readonly RigNode[], source: readonly RigNode[]): Int32Array {
  const byName = new Map<string, number>();
  source.forEach((node, index) => {
    if (!byName.has(node.name)) byName.set(node.name, index);
  });
  return Int32Array.from(target, (node) => byName.get(node.name) ?? -1);
}

const motion = quat.create();
const rest = quat.create();
const posed = quat.create();

/**
 * Poses `target` with the motion `pose` makes on `source`: each mapped node (`map`, from
 * nodesByName) takes its source node's rotation from rest — taken in the parent's frame, as
 * `posed · rest⁻¹` — on its own rest rotation, and its translation and scale moved from rest
 * likewise. Where the two rests agree this is the source's pose; where they differ (a twist
 * helper rolled another way, hair rooted elsewhere) the node keeps its own rest and moves as
 * the source's does. Unmapped nodes are left as they are.
 */
export function poseFromSource(
  out: LocalPose,
  target: readonly RigNode[],
  pose: LocalPose,
  source: readonly RigNode[],
  map: Int32Array,
): void {
  for (let i = 0; i < map.length; i++) {
    const j = map[i];
    if (j < 0) continue;
    const own = target[i];
    const theirs = source[j];
    for (let a = 0; a < 3; a++) {
      out.translations[i * 3 + a] =
        own.translation[a] + pose.translations[j * 3 + a] - theirs.translation[a];
      const restScale = theirs.scale[a];
      out.scales[i * 3 + a] =
        restScale === 0
          ? pose.scales[j * 3 + a]
          : (own.scale[a] * pose.scales[j * 3 + a]) / restScale;
    }
    quat.set(
      posed,
      pose.rotations[j * 4],
      pose.rotations[j * 4 + 1],
      pose.rotations[j * 4 + 2],
      pose.rotations[j * 4 + 3],
    );
    quat.set(rest, theirs.rotation[0], theirs.rotation[1], theirs.rotation[2], theirs.rotation[3]);
    quat.multiply(motion, posed, quat.conjugate(rest, rest));
    quat.set(rest, own.rotation[0], own.rotation[1], own.rotation[2], own.rotation[3]);
    quat.multiply(posed, motion, rest);
    out.rotations.set(posed, i * 4);
  }
}
