import type { RigNode } from '../rig';
import { nodePaths } from '../rig';
import type { ClothChainJson, ClothJson } from './cloth';
import type { RestSkinnedVertices } from './tips';

/**
 * A particle collides as a sphere at its joint, and the bone from its parent as a capsule, but
 * the mesh the bone carries need not lie on that line: a skirt panel's surface sits inside its
 * bones toward the body by up to a few centimetres. A collider the joint clears can then still
 * show through the mesh. Each particle's radius grows to reach the mesh its bone carries on the
 * side toward the garment's own axis (vertical through its anchored roots, along its gravity):
 * the side the body is on.
 */
export function fitClothRadii(
  json: ClothJson,
  nodes: readonly RigNode[],
  roots: readonly number[],
  rest: Float32Array,
  vertices: RestSkinnedVertices,
  extraPaths?: ReadonlyMap<string, number>,
): ClothJson {
  const paths = nodePaths(nodes, roots);
  for (const [path, node] of extraPaths ?? []) paths.set(path, node);
  const at = (node: number) => [rest[node * 16 + 12], rest[node * 16 + 13], rest[node * 16 + 14]];

  interface Bone {
    cloth: number;
    local: number;
    head: number[]; // the parent's joint
    tail: number[]; // this particle's joint
  }
  const boneOf = new Map<number, Bone>();
  const axes = json.cloths.map((cloth) => {
    const anchors = cloth.nodes
      .filter((_, i) => cloth.parents[i] < 0)
      .map((p) => at(paths.get(p)!));
    const centre = [0, 1, 2].map((k) => anchors.reduce((s, a) => s + a[k], 0) / anchors.length);
    const g = cloth.gravityDirection;
    const length = Math.hypot(g[0], g[1], g[2]) || 1;
    return { centre, up: [g[0] / length, g[1] / length, g[2] / length] };
  });
  json.cloths.forEach((cloth, c) => {
    cloth.nodes.forEach((path, i) => {
      const parent = cloth.parents[i];
      const node = paths.get(path);
      if (parent < 0 || node === undefined) return;
      boneOf.set(node, {
        cloth: c,
        local: i,
        head: at(paths.get(cloth.nodes[parent])!),
        tail: at(node),
      });
    });
  });

  // Distance from the garment's axis
  const radial = (p: ArrayLike<number>, c: number) => {
    const { centre, up } = axes[c];
    const d = [p[0] - centre[0], p[1] - centre[1], p[2] - centre[2]];
    const along = d[0] * up[0] + d[1] * up[1] + d[2] * up[2];
    return Math.hypot(d[0] - up[0] * along, d[1] - up[1] * along, d[2] - up[2] * along);
  };

  const reach = json.cloths.map((cloth) => new Float32Array(cloth.nodes.length));
  vertices((vNodes, vWeights, position) => {
    let dominant = -1;
    let weight = 0;
    for (let k = 0; k < 4; k++) {
      if (vWeights[k] > weight) {
        weight = vWeights[k];
        dominant = vNodes[k];
      }
    }
    const bone = boneOf.get(dominant);
    if (!bone) return;
    const { head, tail } = bone;
    const ab = [tail[0] - head[0], tail[1] - head[1], tail[2] - head[2]];
    const l2 = ab[0] ** 2 + ab[1] ** 2 + ab[2] ** 2;
    if (l2 < 1e-12) return;
    const t = Math.min(
      1,
      Math.max(
        0,
        ((position[0] - head[0]) * ab[0] +
          (position[1] - head[1]) * ab[1] +
          (position[2] - head[2]) * ab[2]) /
          l2,
      ),
    );
    const onBone = [head[0] + ab[0] * t, head[1] + ab[1] * t, head[2] + ab[2] * t];
    const inward = radial(onBone, bone.cloth) - radial(position, bone.cloth);
    const r = reach[bone.cloth];
    r[bone.local] = Math.max(r[bone.local], inward);
  });

  return {
    ...json,
    cloths: json.cloths.map((cloth, c): ClothChainJson => {
      const r = reach[c];
      if (!cloth.radius.some((radius, i) => r[i] > radius)) return cloth;
      return { ...cloth, radius: cloth.radius.map((radius, i) => Math.max(radius, r[i])) };
    }),
  };
}
