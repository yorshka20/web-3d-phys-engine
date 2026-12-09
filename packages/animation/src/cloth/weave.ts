import type { DerivedNode, RigNode } from '../rig';
import { nodePaths } from '../rig';
import type { ClothChainJson, ClothJson } from './cloth';

/**
 * Cloth weaving: turns a garment authored as independent bone chains (a skirt, a coat's hem)
 * into a net. The skin says which chains are neighbours — two chains sharing vertices are side
 * by side on the garment — and orders each garment's chains into a strip or a ring. Between two
 * neighbouring chains the weave adds virtual chains (derived nodes, a blend of the two chains'
 * bones), links side by side bones so the garment holds together as a surface, and moves the
 * share of each vertex that the authored chains blended linearly onto the nearest bones of the
 * denser net.
 *
 * Without simulation the net reproduces the authored deformation: a virtual bone sits where the
 * blend of its two chains puts it, and a vertex keeps the place it had between them.
 */

/** Virtual chains between two neighbouring chains. */
export const CLOTH_WEAVE_DENSITY = 3;

// Vertices two chains must share to count as neighbours: below it they only brush at a seam
const MIN_SHARED_VERTICES = 8;

/** The skinned vertices, by node: four (node, weight) pairs per vertex. */
export type SkinnedVertices = (
  visit: (nodes: ArrayLike<number>, weights: ArrayLike<number>) => void,
) => void;

export interface ClothWeave {
  // cloth.json with each woven garment's virtual chains and links added
  json: ClothJson;
  // The virtual bones: append `nodes` to the model's nodes (they take the indices `derived`
  // names) and `derived` to its derived nodes
  nodes: RigNode[];
  derived: DerivedNode[];
  /**
   * A vertex's four (node, weight) pairs, rebound onto the woven net in place. Returns whether
   * it changed.
   */
  reweight(nodes: number[], weights: number[]): boolean;
}

interface Chain {
  bones: number[]; // node per depth
}

interface Garment {
  cloth: number;
  ring: boolean;
  // Fine chains in order, the authored ones every (density + 1)-th
  fine: number[][]; // node per depth
  chainPosition: Map<number, number>; // authored chain -> its order in the garment
  chainCount: number;
}

interface BoneRef {
  cloth: number;
  chain: number; // within the cloth
  depth: number;
}

// Each root's spine: down from the root through the child whose subtree reaches deepest. The
// bones branching off it (a bag, a belt end hanging from a skirt panel) stay chains of their
// own, outside the weave
function spineChains(chain: ClothChainJson, nodeOf: (path: string) => number): Chain[] {
  const children = new Map<number, number[]>();
  chain.parents.forEach((parent, i) => {
    if (parent >= 0) children.set(parent, [...(children.get(parent) ?? []), i]);
  });
  const height = new Map<number, number>();
  const heightOf = (i: number): number => {
    let h = height.get(i);
    if (h === undefined) {
      h = 1 + Math.max(0, ...(children.get(i) ?? []).map(heightOf));
      height.set(i, h);
    }
    return h;
  };
  const chains: Chain[] = [];
  chain.parents.forEach((parent, root) => {
    if (parent >= 0) return;
    const bones: number[] = [];
    for (let at: number | undefined = root; at !== undefined;) {
      bones.push(nodeOf(chain.nodes[at]));
      const next: number[] = children.get(at) ?? [];
      at = next.reduce<number | undefined>(
        (best, c) => (best === undefined || heightOf(c) > heightOf(best) ? c : best),
        undefined,
      );
    }
    chains.push({ bones });
  });
  return chains;
}

// Each component of the neighbour graph (every chain keeping its two strongest mutual
// neighbours) in order along it, and whether it closes into a ring
function orderChains(
  count: number,
  shared: Map<string, number>,
): { order: number[]; ring: boolean }[] {
  const strongest = Array.from({ length: count }, (_, c) =>
    [...shared]
      .map(([key, n]) => {
        const [a, b] = key.split('|').map(Number);
        return { other: a === c ? b : b === c ? a : -1, n };
      })
      .filter((e) => e.other >= 0 && e.n >= MIN_SHARED_VERTICES)
      .sort((x, y) => y.n - x.n)
      .slice(0, 2)
      .map((e) => e.other),
  );
  const neighbours = strongest.map((list, c) => list.filter((o) => strongest[o].includes(c)));
  const seen = new Uint8Array(count);
  const components: { order: number[]; ring: boolean }[] = [];
  const walk = (start: number) => {
    const order = [start];
    seen[start] = 1;
    for (let at = start; ;) {
      const next = neighbours[at].find((o) => !seen[o]);
      if (next === undefined) break;
      order.push(next);
      seen[next] = 1;
      at = next;
    }
    return order;
  };
  // Strips from their ends first, then whatever is left is a ring
  for (let c = 0; c < count; c++) {
    if (!seen[c] && neighbours[c].length === 1) components.push({ order: walk(c), ring: false });
  }
  for (let c = 0; c < count; c++) {
    if (seen[c] || neighbours[c].length === 0) continue;
    const order = walk(c);
    const last = order[order.length - 1];
    components.push({ order, ring: order.length > 2 && neighbours[last].includes(c) });
  }
  return components.filter((c) => c.order.length > 1);
}

/**
 * Weave the garments of `json` on a model's hierarchy. `vertices` is walked twice: once to find
 * the neighbouring chains, and `reweight` is meant for the second walk.
 */
export function weaveCloth(
  json: ClothJson,
  nodes: readonly RigNode[],
  roots: readonly number[],
  vertices: SkinnedVertices,
  density = CLOTH_WEAVE_DENSITY,
): ClothWeave {
  const paths = nodePaths(nodes, roots);
  const nodeName = (node: number) =>
    node < nodes.length ? nodes[node].name : addedNodes[node - nodes.length].name;
  const nodeOf = (path: string) => {
    const node = paths.get(path);
    if (node === undefined) throw new Error(`weaveCloth: no node ${path} on the model`);
    return node;
  };

  const boneOf = new Map<number, BoneRef>();
  const chainsOf: Chain[][] = json.cloths.map((cloth, c) => {
    const chains = spineChains(cloth, nodeOf);
    chains.forEach((chain, k) =>
      chain.bones.forEach((node, depth) => boneOf.set(node, { cloth: c, chain: k, depth })),
    );
    return chains;
  });

  // Chains sharing vertices, per cloth
  const shared = json.cloths.map(() => new Map<string, number>());
  vertices((vNodes, vWeights) => {
    let cloth = -1;
    const chains: number[] = [];
    for (let k = 0; k < 4; k++) {
      if (vWeights[k] <= 0) continue;
      const bone = boneOf.get(vNodes[k]);
      if (!bone) continue;
      if (cloth >= 0 && bone.cloth !== cloth) return;
      cloth = bone.cloth;
      if (!chains.includes(bone.chain)) chains.push(bone.chain);
    }
    for (let i = 0; i < chains.length; i++) {
      for (let j = i + 1; j < chains.length; j++) {
        const key =
          chains[i] < chains[j] ? `${chains[i]}|${chains[j]}` : `${chains[j]}|${chains[i]}`;
        shared[cloth].set(key, (shared[cloth].get(key) ?? 0) + 1);
      }
    }
  });

  const out: ClothJson = { ...json, cloths: [...json.cloths] };
  const addedNodes: RigNode[] = [];
  const derived: DerivedNode[] = [];
  const garmentOf = new Map<string, Garment>(); // `${cloth}|${chain}` -> its garment

  json.cloths.forEach((cloth, c) => {
    const chains = chainsOf[c];
    if (chains.length < 2) return;
    const local = new Map<number, number>(); // node -> index in the cloth's nodes
    cloth.nodes.forEach((path, i) => local.set(nodeOf(path), i));
    const woven: ClothChainJson = {
      ...cloth,
      nodes: [...cloth.nodes],
      parents: [...cloth.parents],
      radius: [...cloth.radius],
      gravity: cloth.gravity && [...cloth.gravity],
      drag: cloth.drag && [...cloth.drag],
      restore: cloth.restore && [...cloth.restore],
      clampAngle: cloth.clampAngle && [...cloth.clampAngle],
      worldMove: [...cloth.worldMove],
      worldRotation: [...cloth.worldRotation],
      stiffness: [...cloth.stiffness],
    };
    out.cloths[c] = woven;
    const links: [number, number][] = [...(woven.links ?? [])];
    // A virtual bone, `t` of the way from node a (cloth index i) to node b (cloth index j)
    const addVirtual = (a: number, i: number, b: number, j: number, t: number, parent: number) => {
      const node = nodes.length + addedNodes.length;
      const name = `${nodeName(a)}~${nodeName(b)}@${t.toFixed(3)}`;
      addedNodes.push({
        name,
        translation: [0, 0, 0],
        rotation: [0, 0, 0, 1],
        scale: [1, 1, 1],
        children: [],
      });
      derived.push({ node, a, b, t });
      const index = woven.nodes.length;
      woven.nodes.push(name);
      woven.parents.push(parent);
      const mix = (list: number[]) => list[i] + (list[j] - list[i]) * t;
      woven.radius.push(mix(woven.radius));
      woven.gravity?.push(mix(woven.gravity!));
      woven.drag?.push(mix(woven.drag!));
      woven.restore?.push(mix(woven.restore!));
      woven.clampAngle?.push(mix(woven.clampAngle!));
      woven.worldMove.push(mix(woven.worldMove));
      woven.worldRotation.push(mix(woven.worldRotation));
      woven.stiffness.push(mix(woven.stiffness));
      local.set(node, index);
      return node;
    };

    for (const { order, ring } of orderChains(chains.length, shared[c])) {
      const fine: number[][] = [];
      const fineLocal: number[][] = []; // index in the woven cloth's nodes, per depth
      const pairs = ring ? order.length : order.length - 1;
      for (let p = 0; p < order.length; p++) {
        const a = chains[order[p]].bones;
        fine.push(a);
        fineLocal.push(a.map((node) => local.get(node)!));
        if (p >= pairs) continue;
        const b = chains[order[(p + 1) % order.length]].bones;
        const length = Math.min(a.length, b.length);
        for (let v = 1; v <= density; v++) {
          const t = v / (density + 1);
          const bones: number[] = [];
          for (let depth = 0; depth < length; depth++) {
            const parent = depth === 0 ? -1 : local.get(bones[depth - 1])!;
            bones.push(
              addVirtual(a[depth], local.get(a[depth])!, b[depth], local.get(b[depth])!, t, parent),
            );
          }
          fine.push(bones);
          fineLocal.push(bones.map((node) => local.get(node)!));
        }
      }
      // Side by side bones of neighbouring fine chains; the anchored roots need none
      const fineCount = fine.length;
      for (let f = 0; f < (ring ? fineCount : fineCount - 1); f++) {
        const x = fineLocal[f];
        const y = fineLocal[(f + 1) % fineCount];
        for (let depth = 1; depth < Math.min(x.length, y.length); depth++)
          links.push([x[depth], y[depth]]);
      }
      const garment: Garment = {
        cloth: c,
        ring,
        fine,
        chainPosition: new Map(order.map((chain, p) => [chain, p])),
        chainCount: order.length,
      };
      for (const chain of order) garmentOf.set(`${c}|${chain}`, garment);
    }
    if (links.length > 0) woven.links = links;
  });

  // A woven node, the bone `depth` down the fine chain, its last bone past its end
  const fineBone = (garment: Garment, f: number, depth: number) => {
    const chain = garment.fine[f];
    return chain[Math.min(depth, chain.length - 1)];
  };

  const reweight = (vNodes: number[], vWeights: number[]): boolean => {
    let garment: Garment | undefined;
    let total = 0;
    let dominant = -1;
    let dominantWeight = 0;
    const perChain = new Map<number, number>();
    let depthSum = 0;
    const kept: { node: number; weight: number }[] = [];
    for (let k = 0; k < 4; k++) {
      const w = vWeights[k];
      if (w <= 0) continue;
      const bone = boneOf.get(vNodes[k]);
      const g = bone && garmentOf.get(`${bone.cloth}|${bone.chain}`);
      if (!bone || !g) {
        kept.push({ node: vNodes[k], weight: w });
        continue;
      }
      if (garment && g !== garment) return false;
      garment = g;
      total += w;
      depthSum += w * bone.depth;
      const sum = (perChain.get(bone.chain) ?? 0) + w;
      perChain.set(bone.chain, sum);
      if (sum > dominantWeight) {
        dominantWeight = sum;
        dominant = bone.chain;
      }
    }
    if (!garment || total <= 0) return false;

    // Where the vertex sits across the garment (in authored chains) and down it (in bones)
    const m = garment.chainCount;
    const home = garment.chainPosition.get(dominant)!;
    let across = 0;
    for (const [chain, w] of perChain) {
      let d = garment.chainPosition.get(chain)! - home;
      if (garment.ring) d -= Math.round(d / m) * m;
      across += w * d;
    }
    let u = home + across / total;
    if (garment.ring) u = ((u % m) + m) % m;
    else u = Math.min(Math.max(u, 0), m - 1);
    const down = depthSum / total;

    const fineCount = garment.fine.length;
    const fu = u * (density + 1);
    const f0 = Math.floor(fu);
    const alpha = fu - f0;
    const f1 = garment.ring ? (f0 + 1) % fineCount : Math.min(f0 + 1, fineCount - 1);
    const d0 = Math.floor(down);
    const beta = down - d0;
    const merged = new Map<number, number>();
    const put = (node: number, w: number) => {
      if (w > 0) merged.set(node, (merged.get(node) ?? 0) + w);
    };
    put(fineBone(garment, f0 % fineCount, d0), total * (1 - alpha) * (1 - beta));
    put(fineBone(garment, f0 % fineCount, d0 + 1), total * (1 - alpha) * beta);
    put(fineBone(garment, f1, d0), total * alpha * (1 - beta));
    put(fineBone(garment, f1, d0 + 1), total * alpha * beta);
    for (const { node, weight } of kept) put(node, weight);

    const ranked = [...merged].sort((x, y) => y[1] - x[1]).slice(0, 4);
    const before = vWeights.reduce((s, w) => s + Math.max(w, 0), 0);
    const after = ranked.reduce((s, [, w]) => s + w, 0);
    for (let k = 0; k < 4; k++) {
      vNodes[k] = ranked[k]?.[0] ?? 0;
      vWeights[k] = ranked[k] ? (ranked[k][1] * before) / after : 0;
    }
    return true;
  };

  return { json: out, nodes: addedNodes, derived, reweight };
}
