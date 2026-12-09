import { describe, expect, it } from 'vitest';
import { type RigNode, restWorldMatrices } from '../../rig';
import type { ClothJson } from '../cloth';
import { extendClothTips } from '../tips';

const node = (
  name: string,
  children: number[],
  translation: [number, number, number],
): RigNode => ({
  name,
  translation,
  rotation: [0, 0, 0, 1],
  scale: [1, 1, 1],
  children,
});

// Root, and a chain hanging from it: A0 at the origin, A1 0.1 below
const nodes: RigNode[] = [
  node('Root', [1], [0, 0, 0]),
  node('A0', [2], [0, 0, 0]),
  node('A1', [], [0, -0.1, 0]),
];

const json: ClothJson = {
  schemaVersion: 1,
  colliders: [],
  cloths: [
    {
      name: 'skirt',
      nodes: ['A0', 'A0/A1'],
      parents: [-1, 0],
      radius: [0.01, 0.02],
      gravityDirection: [0, -1, 0],
      worldMove: [0, 0],
      worldRotation: [0, 0],
      maxMoveSpeed: 3,
      maxRotationSpeed: 720,
      stiffness: [1, 0.5],
      averageRotation: false,
      collision: true,
      friction: 0,
      colliders: [],
      blendWeight: 1,
    },
  ],
};

describe('extendClothTips', () => {
  it('hangs a particle below a tip bone where its mesh ends', () => {
    const rest = restWorldMatrices({ nodes, roots: [0], meshes: [], instances: [] });
    const { json: out, nodes: added } = extendClothTips(json, nodes, [0], rest, (visit) => {
      // The hem, weighted to A1, reaches 0.15 below it; a vertex above it changes nothing
      visit([2, 0, 0, 0], [1, 0, 0, 0], [0.02, -0.25, 0]);
      visit([2, 1, 0, 0], [0.6, 0.4, 0, 0], [0, -0.05, 0]);
    });
    expect(added).toHaveLength(1);
    expect(added[0].parent).toBe(2);
    expect(added[0].node.translation[1]).toBeCloseTo(-0.15);
    const cloth = out.cloths[0];
    expect(cloth.nodes[2]).toBe('A0/A1/A1~hem');
    expect(cloth.parents[2]).toBe(1);
    expect(cloth.radius[2]).toBe(0.02);
    expect(cloth.stiffness[2]).toBe(0.5);
    // The source is left as it was
    expect(json.cloths[0].nodes).toHaveLength(2);
  });

  it('leaves a tip whose mesh ends at its joint', () => {
    const rest = restWorldMatrices({ nodes, roots: [0], meshes: [], instances: [] });
    const { nodes: added } = extendClothTips(json, nodes, [0], rest, (visit) =>
      visit([2, 0, 0, 0], [1, 0, 0, 0], [0, -0.103, 0]),
    );
    expect(added).toHaveLength(0);
  });
});
