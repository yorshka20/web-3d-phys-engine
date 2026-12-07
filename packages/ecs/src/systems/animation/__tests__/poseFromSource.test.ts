import { quat } from 'gl-matrix';
import { describe, expect, it } from 'vitest';
import type { RigNode } from '@animation/rig';
import { nodesByName, poseFromSource } from '../poseFromSource';

const node = (
  name: string,
  rotation: [number, number, number, number] = [0, 0, 0, 1],
): RigNode => ({
  name,
  translation: [0, 1, 0],
  rotation,
  scale: [1, 1, 1],
  children: [],
});

const pose = (count: number) => ({
  translations: new Float32Array(count * 3),
  rotations: new Float32Array(count * 4),
  scales: new Float32Array(count * 3).fill(1),
});

describe('poseFromSource', () => {
  const turn = quat.setAxisAngle(quat.create(), [0, 0, 1], Math.PI / 3);
  const roll = quat.setAxisAngle(quat.create(), [1, 0, 0], Math.PI / 2);
  const source = [node('spine'), node('helper')];
  const target = [
    node('ribbon'),
    node('helper', [roll[0], roll[1], roll[2], roll[3]]),
    node('spine'),
  ];

  it('maps nodes by name', () => {
    expect([...nodesByName(target, source)]).toEqual([-1, 1, 0]);
  });

  it("gives a node of the same rest the source's pose, another rest the same motion", () => {
    const from = pose(2);
    from.translations.set([0, 1.5, 0, 0, 1, 0]);
    from.rotations.set([...turn, ...turn]);
    const out = pose(3);
    out.rotations.set([0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1]);
    poseFromSource(out, target, from, source, nodesByName(target, source));
    expect([...out.translations.subarray(6, 9)]).toEqual([0, 1.5, 0]);
    expect([...out.rotations.subarray(8, 12)].map((v) => +v.toFixed(5))).toEqual(
      [...turn].map((v) => +v.toFixed(5)),
    );
    const expected = quat.multiply(quat.create(), turn, roll);
    expect([...out.rotations.subarray(4, 8)].map((v) => +v.toFixed(5))).toEqual(
      [...expected].map((v) => +v.toFixed(5)),
    );
    expect([...out.rotations.subarray(0, 4)]).toEqual([0, 0, 0, 1]);
  });
});
