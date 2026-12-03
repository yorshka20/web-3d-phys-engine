import assert from 'node:assert/strict';
import { test } from 'node:test';

import { EffectCook } from '../vfx.mjs';

const transform = (gameObject, position, rotation, children) => ({
  type: 'Transform',
  data: {
    m_GameObject: { m_PathID: gameObject },
    m_LocalPosition: { X: position[0], Y: position[1], Z: position[2] },
    m_LocalRotation: { X: rotation[0], Y: rotation[1], Z: rotation[2], W: rotation[3] },
    m_LocalScale: { X: 2, Y: 2, Z: 2 },
    m_Children: children.map((id) => ({ m_PathID: id })),
  },
});
const gameObject = (name) => ({ type: 'GameObject', data: { m_Name: name, m_Components: [] } });

test('the effect root is the spawn point: its position and rotation are dropped, scale kept', () => {
  const half = Math.SQRT1_2;
  const prefab = {
    root: 1,
    objects: {
      1: transform(10, [3.44, 0.86, -18.26], [0, half, 0, half], [2]),
      2: transform(20, [1, 2, 3], [0, half, 0, half], []),
      10: gameObject('root'),
      20: gameObject('child'),
    },
  };
  const stats = { unsupported: new Map() };
  const effect = new EffectCook('fx', prefab, {}, stats).cook();
  const [root, child] = effect.nodes;
  assert.deepEqual(root.position, [0, 0, 0]);
  assert.deepEqual(root.rotation, [0, 0, 0, 1]);
  assert.deepEqual(root.scale, [2, 2, 2]);
  assert.deepEqual(child.position, [-1, 2, 3]);
  assert.notDeepEqual(child.rotation, [0, 0, 0, 1]);
});

test('a SkinnedMeshRenderer is kept and marked skinned, a MeshRenderer is not', () => {
  const withComponents = (name, ids) => ({
    type: 'GameObject',
    data: { m_Name: name, m_Components: ids.map((id) => ({ m_PathID: id })) },
  });
  const prefab = {
    root: 1,
    objects: {
      1: transform(10, [0, 0, 0], [0, 0, 0, 1], [2, 3]),
      2: transform(20, [0, 0, 0], [0, 0, 0, 1], []),
      3: transform(30, [0, 0, 0], [0, 0, 0, 1], []),
      10: gameObject('root'),
      20: withComponents('rigid', [21, 22]),
      21: { type: 'MeshFilter', data: { m_Mesh: { m_PathID: 90 } } },
      22: { type: 'MeshRenderer', data: { m_Materials: [{ m_PathID: 91 }] } },
      30: withComponents('skinned', [31]),
      31: {
        type: 'SkinnedMeshRenderer',
        data: { m_Mesh: { m_PathID: 90 }, m_Materials: [{ m_PathID: 91 }] },
      },
      90: { type: 'Mesh', name: 'S_mesh', file: 'meshes/S_mesh.obj' },
      91: { type: 'Material', name: 'M_fx' },
    },
  };
  const stats = { unsupported: new Map(), meshRenderers: 0, materialsMissing: new Set() };
  const effect = new EffectCook('fx', prefab, { M_fx: {} }, stats).cook();
  assert.deepEqual(effect.meshRenderers, [
    { node: 1, mesh: 'meshes/S_mesh.glb', materials: ['M_fx'] },
    { node: 2, mesh: 'meshes/S_mesh.glb', materials: ['M_fx'], skinned: true },
  ]);
  assert.ok(effect.unsupported.includes('SkinnedMeshRenderer:bindposesNotExported@skinned'));
});
