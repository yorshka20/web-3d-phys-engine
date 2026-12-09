import { describe, expect, it } from 'vitest';
import type { FacialRegion, FacialRig } from '../../facial/facial';
import { SequenceRun } from '../../sequence/evaluate';
import { emptySequence } from '../../sequence/types';
import { mmdFacialSampler } from '../face';
import type { VmdMorphTrack } from '../vmd';

const ctrls: [string, FacialRegion][] = [
  ['eye_normal_L_ctrl', 'eyeL'],
  ['eye_close_L_ctrl', 'eyeL'],
  ['mouth_a_ctrl', 'mouth'],
  ['brow_up_L_ctrl', 'browL'],
];

const rig = {
  ctrlNames: ctrls.map(([name]) => name),
  ctrlIndex: new Map(ctrls.map(([name], i) => [name, i])),
  ctrlRegion: ctrls.map(([, region]) => region),
} as unknown as FacialRig;
const pose = Float32Array.from([1, 0, 0, 0.5]);

const track = (frames: number[], weights: number[]): VmdMorphTrack => ({
  frames: Float32Array.from(frames),
  weights: Float32Array.from(weights),
});

const morphs = new Map([
  ['blink', track([0, 30], [0, 1])],
  ['a', track([0], [0.4])],
  ['unmapped', track([0], [1])],
]);

const table = new Map([
  ['blink', [{ ctrl: 'eye_close_L_ctrl', weight: 1 }]],
  [
    'a',
    [
      { ctrl: 'mouth_a_ctrl', weight: 1 },
      { ctrl: 'missing_ctrl', weight: 1 },
    ],
  ],
]);

describe('MMD expressions on a face rig', () => {
  it('maps the expressions the table and the rig both know, keying their regions', () => {
    const face = mmdFacialSampler(morphs, table, rig)!;
    expect([...face.regions].sort()).toEqual(['eyeL', 'mouth']);
    expect(face.pausesBlink).toBe(true);
    const out = new Float32Array(4);
    face.add(0.5, out);
    expect(out[1]).toBeCloseTo(0.5);
    expect(out[2]).toBeCloseTo(0.4);
  });

  it('replaces the resting pose only in the regions a running item keys', () => {
    const sequence = emptySequence();
    sequence.tracks.find((t) => t.kind === 'face')!.items = [
      { source: 'f', start: 1, in: 0, out: 1 },
    ];
    const run = new SequenceRun(sequence, (x) => x);
    const face = mmdFacialSampler(morphs, table, rig)!;
    run.facialOf = (source) => (source === 'f' ? face : undefined);
    const out = new Float32Array(4);
    run.seek(0.5);
    expect(run.facial(rig, pose, out)).toBeUndefined();
    run.seek(1.5);
    expect(run.facial(rig, pose, out)).toBe(true);
    // eye and mouth from the motion; the brow keeps the resting pose
    expect(Array.from(out).map((v) => Math.round(v * 100) / 100)).toEqual([0, 0.5, 0.4, 0.5]);
  });
});
