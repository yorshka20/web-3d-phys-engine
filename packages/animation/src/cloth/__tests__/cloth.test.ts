import { describe, expect, it } from 'vitest';
import type { AnimatedModel, RigNode } from '../../rig';
import {
  CLOTH_SHAPE_CAPSULE,
  type ClothJson,
  clothSkinEntries,
  poseClothColliders,
  poseClothParticles,
  readClothRig,
} from '../cloth';

const node = (name: string, children: number[] = []): RigNode => ({
  name,
  translation: [0, 0, 0],
  rotation: [0, 0, 0, 1],
  scale: [1, 1, 1],
  children,
});

// Root/Hip/{A1/A2/A3, B1/B2, Leg/Collider}
const model: AnimatedModel = {
  nodes: [
    node('Root', [1]),
    node('Hip', [2, 5, 7]),
    node('A1', [3]),
    node('A2', [4]),
    node('A3'),
    node('B1', [6]),
    node('B2'),
    node('Leg', [8]),
    node('Collider'),
  ],
  roots: [0],
  meshes: [],
  instances: [],
};

const chain = (name: string, nodes: string[], parents: number[]) => ({
  name,
  nodes,
  parents,
  radius: nodes.map(() => 0.01),
  gravity: nodes.map(() => -9.8),
  gravityDirection: [0, 2, 0],
  worldMove: nodes.map(() => 0.5),
  worldRotation: nodes.map(() => 0.5),
  maxMoveSpeed: 3,
  maxRotationSpeed: 720,
  stiffness: nodes.map(() => 1),
  clampAngle: nodes.map((_, i) => i * 10),
  averageRotation: true,
  collision: true,
  friction: 0.1,
  colliders: [0],
  resetTeleport: { distance: 0.2, rotation: 45 },
  blendWeight: 1,
});

const json: ClothJson = {
  schemaVersion: 1,
  colliders: [
    {
      node: 'Hip/Leg/Collider',
      shape: 'capsule',
      a: [0.3, 0, 0],
      b: [0, 0, 0],
      ra: 0.05,
      rb: 0.09,
    },
  ],
  cloths: [
    chain('a', ['Hip/A1', 'Hip/A1/A2', 'Hip/A1/A2/A3'], [-1, 0, 1]),
    chain('b', ['Hip/B1', 'Hip/B1/B2'], [-1, 0]),
  ],
};

describe('readClothRig', () => {
  const rig = readClothRig(model, json);

  it('orders the particles by depth, one contiguous range per level', () => {
    expect(rig.particleCount).toBe(5);
    expect([...rig.levels]).toEqual([0, 2, 4, 5]);
    expect([...rig.node]).toEqual([2, 5, 3, 6, 4]);
    expect([...rig.parent]).toEqual([-1, -1, 0, 1, 2]);
    expect([...rig.cloth]).toEqual([0, 1, 0, 1, 0]);
  });

  it('lists each particle’s children', () => {
    const children = (p: number) => [
      ...rig.children.subarray(rig.childStart[p], rig.childStart[p] + rig.childCount[p]),
    ];
    expect(children(0)).toEqual([2]);
    expect(children(1)).toEqual([3]);
    expect(children(2)).toEqual([4]);
    expect(children(4)).toEqual([]);
  });

  it('converts angles to radians and normalizes the gravity direction', () => {
    expect(rig.clampAngle[2]).toBeCloseTo((10 * Math.PI) / 180);
    expect(rig.cloths[0].gravityDirection).toEqual([0, 1, 0]);
    expect(rig.cloths[0].maxRotationSpeed).toBeCloseTo(4 * Math.PI);
    expect(rig.teleportDistance).toBe(0.2);
  });

  it('binds colliders to their nodes', () => {
    expect(rig.colliders.node[0]).toBe(8);
    expect(rig.colliders.shape[0]).toBe(CLOTH_SHAPE_CAPSULE);
    expect([...rig.cloths[1].colliders]).toEqual([0]);
  });

  it('rejects a path the model lacks', () => {
    const bad = { ...json, cloths: [chain('x', ['Hip/Missing'], [-1])] };
    expect(() => readClothRig(model, bad)).toThrow('no node Hip/Missing');
  });
});

describe('posing the cloth', () => {
  // Every node at the identity, Collider (node 8) moved to (1, 2, 3) and turned 90° about z
  const world = new Float32Array(9 * 16);
  for (let i = 0; i < 9; i++) world.set([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1], i * 16);
  world.set([0, 1, 0, 0, -1, 0, 0, 0, 0, 0, 1, 0, 1, 2, 3, 1], 8 * 16);
  const rig = readClothRig(model, json);

  it('places the colliders on their nodes', () => {
    const out = new Float32Array(8);
    poseClothColliders(rig, world, out);
    // a = (0.3, 0, 0) turned onto +y, then moved
    expect([...out].map((v) => +v.toFixed(5))).toEqual([1, 2.3, 3, 0.05, 1, 2, 3, 0.09]);
  });

  it('copies each particle its node matrix', () => {
    const out = new Float32Array(rig.particleCount * 16);
    world[2 * 16 + 12] = 7; // A1
    poseClothParticles(rig, world, out);
    expect(out[12]).toBe(7);
  });

  it('pairs the particles a skin binds with their joint index', () => {
    // Joints: B2 (node 6) at 0, A1 (node 2) at 1
    const entries = clothSkinEntries(rig, [6, 2]);
    const pairs: number[][] = [];
    for (let i = 0; i < entries.length; i += 2) pairs.push([rig.node[entries[i]], entries[i + 1]]);
    expect(pairs.sort()).toEqual([
      [2, 1],
      [6, 0],
    ]);
  });
});
