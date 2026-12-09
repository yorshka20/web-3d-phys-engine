import { describe, expect, it } from 'vitest';
import { type AnimatedModel, type RigNode, restWorldMatrices } from '../../rig';
import { type ClothJson, readClothRig } from '../cloth';
import { weaveCloth } from '../weave';

const node = (
  name: string,
  children: number[] = [],
  translation: [number, number, number] = [0, 0, 0],
): RigNode => ({ name, translation, rotation: [0, 0, 0, 1], scale: [1, 1, 1], children });

// Root/Hip and `count` chains of three bones around it, 0.1 out and hanging 0.1 per bone:
// chain c is nodes 2 + 3c .. 4 + 3c
function skirtModel(count: number): AnimatedModel {
  const nodes: RigNode[] = [node('Root', [1]), node('Hip', [])];
  for (let c = 0; c < count; c++) {
    const angle = (c / count) * Math.PI * 2;
    const base = nodes.length;
    nodes[1].children.push(base);
    nodes.push(node(`S${c}_1`, [base + 1], [Math.cos(angle) * 0.1, 0, Math.sin(angle) * 0.1]));
    nodes.push(node(`S${c}_2`, [base + 2], [0, -0.1, 0]));
    nodes.push(node(`S${c}_3`, [], [0, -0.1, 0]));
  }
  return { nodes, roots: [0], meshes: [], instances: [] };
}

const bone = (chain: number, depth: number) => 2 + chain * 3 + depth;

function skirtJson(count: number): ClothJson {
  const nodes: string[] = [];
  const parents: number[] = [];
  for (let c = 0; c < count; c++) {
    nodes.push(`Hip/S${c}_1`, `Hip/S${c}_1/S${c}_2`, `Hip/S${c}_1/S${c}_2/S${c}_3`);
    parents.push(-1, c * 3, c * 3 + 1);
  }
  const each = (v: number) => nodes.map(() => v);
  return {
    schemaVersion: 1,
    colliders: [],
    cloths: [
      {
        name: 'skirt',
        nodes,
        parents,
        radius: nodes.map((_, i) => 0.01 * (1 + (i % 3))),
        gravityDirection: [0, -1, 0],
        worldMove: each(0),
        worldRotation: each(0),
        maxMoveSpeed: 3,
        maxRotationSpeed: 720,
        stiffness: each(1),
        averageRotation: false,
        collision: false,
        friction: 0,
        colliders: [],
        blendWeight: 1,
      },
    ],
  };
}

type Vertex = [number[], number[]];

// Per neighbouring pair (closing the ring when `ring`), vertices half on each chain at depth 1;
// and per chain, vertices on its own depth 1 bone alone
function skirtVertices(count: number, ring: boolean): Vertex[] {
  const out: Vertex[] = [];
  const pairs = ring ? count : count - 1;
  for (let c = 0; c < pairs; c++) {
    for (let k = 0; k < 10; k++) {
      out.push([
        [bone(c, 1), bone((c + 1) % count, 1), 0, 0],
        [0.5, 0.5, 0, 0],
      ]);
    }
  }
  for (let c = 0; c < count; c++)
    out.push([
      [bone(c, 1), 0, 0, 0],
      [1, 0, 0, 0],
    ]);
  return out;
}

function weave(count: number, ring: boolean) {
  const model = skirtModel(count);
  const vertices = skirtVertices(count, ring);
  // One virtual chain per gap, so the counts below stay small
  const woven = weaveCloth(
    skirtJson(count),
    model.nodes!,
    model.roots!,
    (visit) => {
      for (const [n, w] of vertices) visit(n, w);
    },
    1,
  );
  return { model, vertices, woven };
}

describe('weaveCloth', () => {
  it('adds a virtual chain between each pair of neighbouring chains, closing a ring', () => {
    const { model, woven } = weave(4, true);
    // 4 gaps × 3 bones
    expect(woven.nodes).toHaveLength(12);
    expect(woven.derived).toHaveLength(12);
    expect(woven.derived.every((d) => d.t === 0.5)).toBe(true);
    expect(woven.derived[0]).toMatchObject({
      node: model.nodes!.length,
      a: bone(0, 0),
      b: bone(1, 0),
    });
    // The last gap closes the ring
    expect(woven.derived[9]).toMatchObject({ a: bone(3, 0), b: bone(0, 0) });
    const cloth = woven.json.cloths[0];
    expect(cloth.nodes).toHaveLength(24);
    // Its bones hang from each other, its root anchored, its parameters between its chains'
    expect(cloth.parents.slice(12, 15)).toEqual([-1, 12, 13]);
    expect(cloth.radius[13]).toBeCloseTo(0.02);
    // 8 fine chains around, linked at depths 1 and 2
    expect(cloth.links).toHaveLength(16);
  });

  it('leaves a strip open where its end chains share nothing', () => {
    const { woven } = weave(3, false);
    expect(woven.nodes).toHaveLength(6);
    // 5 fine chains in a row: 4 gaps × 2 depths
    expect(woven.json.cloths[0].links).toHaveLength(8);
  });

  it('places a virtual bone halfway between its chains in the rest pose', () => {
    const { model, woven } = weave(4, true);
    const wovenModel: AnimatedModel = {
      ...model,
      nodes: [...model.nodes!, ...woven.nodes],
      derivedNodes: woven.derived,
    };
    const world = restWorldMatrices(wovenModel);
    const at = (n: number) => Array.from(world.subarray(n * 16 + 12, n * 16 + 15));
    const d = woven.derived[1]; // between chains 0 and 1, depth 1
    const expected = at(d.a).map((v, k) => (v + at(d.b)[k]) / 2);
    at(d.node).forEach((v, k) => expect(v).toBeCloseTo(expected[k]));
  });

  it('moves a vertex blended between two chains onto the virtual bone between them', () => {
    const { woven } = weave(4, true);
    const nodes = [bone(0, 1), bone(1, 1), 0, 0];
    const weights = [0.5, 0.5, 0, 0];
    expect(woven.reweight(nodes, weights)).toBe(true);
    const virtual = woven.derived.find((d) => d.a === bone(0, 1) && d.b === bone(1, 1))!.node;
    expect(nodes[0]).toBe(virtual);
    expect(weights[0]).toBeCloseTo(1);
  });

  it('keeps a vertex on one chain bone where it was', () => {
    const { woven } = weave(4, true);
    const nodes = [bone(2, 1), 0, 0, 0];
    const weights = [1, 0, 0, 0];
    woven.reweight(nodes, weights);
    expect(nodes[0]).toBe(bone(2, 1));
    expect(weights[0]).toBeCloseTo(1);
  });

  it('keeps the share of a vertex the garment does not move', () => {
    const { woven } = weave(4, true);
    const hip = 1;
    const nodes = [bone(3, 1), bone(0, 1), hip, 0];
    const weights = [0.3, 0.3, 0.4, 0];
    woven.reweight(nodes, weights);
    const virtual = woven.derived.find((d) => d.a === bone(3, 1) && d.b === bone(0, 1))!.node;
    const weightOf = (n: number) => weights[nodes.indexOf(n)];
    expect(weightOf(hip)).toBeCloseTo(0.4);
    expect(weightOf(virtual)).toBeCloseTo(0.6);
  });
});

describe('readClothRig on a woven garment', () => {
  it('groups the links so no two of a group share a particle', () => {
    const { model, woven } = weave(4, true);
    const wovenModel: AnimatedModel = {
      ...model,
      nodes: [...model.nodes!, ...woven.nodes],
      derivedNodes: woven.derived,
    };
    const rig = readClothRig(wovenModel, woven.json);
    expect(rig.particleCount).toBe(24);
    expect(rig.links.length).toBe(32);
    expect(rig.linkGroups[rig.linkGroups.length - 1]).toBe(16);
    for (let g = 0; g + 1 < rig.linkGroups.length; g++) {
      const seen = new Set<number>();
      for (let l = rig.linkGroups[g]; l < rig.linkGroups[g + 1]; l++) {
        for (const p of [rig.links[l * 2], rig.links[l * 2 + 1]]) {
          expect(seen.has(p)).toBe(false);
          seen.add(p);
        }
      }
    }
    // A ring of even length needs two groups
    expect(rig.linkGroups.length - 1).toBe(2);
  });
});
