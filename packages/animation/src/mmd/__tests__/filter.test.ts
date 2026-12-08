import { quat, vec3 } from 'gl-matrix';
import { describe, expect, it } from 'vitest';
import { findVmdDiscontinuities, smoothVmdMotion } from '../filter';
import { sampleVmdBone } from '../sample';
import type { VmdBoneTrack, VmdMotion } from '../vmd';

const LINEAR = [0.25, 0.25, 0.75, 0.75];

// One key per frame from `at(frame)`: [translation x, rotation angle about y]
function dense(count: number, at: (frame: number) => [number, number]): VmdBoneTrack {
  const rotation = (angle: number) =>
    Array.from(quat.setAxisAngle(quat.create(), [0, 1, 0], angle));
  return {
    frames: Float32Array.from({ length: count }, (_, f) => f),
    translations: Float32Array.from(
      Array.from({ length: count }, (_, f) => [at(f)[0], 0, 0]).flat(),
    ),
    rotations: Float32Array.from(
      Array.from({ length: count }, (_, f) => rotation(at(f)[1])).flat(),
    ),
    curves: Float32Array.from(Array.from({ length: count * 4 }, () => LINEAR).flat()),
  };
}

function motion(bones: Record<string, VmdBoneTrack>, frameCount: number): VmdMotion {
  return {
    name: 'test',
    bones: new Map(Object.entries(bones)),
    morphs: new Map(),
    ik: new Map(),
    frameCount,
  };
}

function sample(track: VmdBoneTrack, frame: number): { t: vec3; r: quat } {
  const t = vec3.create();
  const r = quat.create();
  sampleVmdBone(track, frame, t, r);
  return { t, r };
}

describe('smoothVmdMotion', () => {
  it('keeps a steady motion as it is and flattens a one-frame spike', () => {
    const steady = dense(40, (f) => [f * 0.1, f * 0.02]);
    const spiky = dense(40, (f) => [0, f === 20 ? 1 : 0]);
    const smoothed = smoothVmdMotion(motion({ センター: steady, 左腕: spiky }, 39), 1);
    const centre = smoothed.bones.get('センター')!;
    // A linear motion is its own Gaussian average (away from the clamped ends)
    expect(sample(centre, 15).t[0]).toBeCloseTo(1.5, 4);
    const arm = smoothed.bones.get('左腕')!;
    const peak = 2 * Math.acos(Math.min(1, Math.abs(sample(arm, 20).r[3])));
    expect(peak).toBeLessThan(0.5);
    expect(peak).toBeGreaterThan(0.2);
  });

  it('is the motion itself at zero strength', () => {
    const m = motion({ センター: dense(4, (f) => [f, 0]) }, 3);
    expect(smoothVmdMotion(m, 0)).toBe(m);
  });
});

describe('findVmdDiscontinuities', () => {
  it('reports a cut in a smooth motion once, at its frame', () => {
    const cut = dense(60, (f) => [0, f * 0.02 + (f >= 30 ? 1.2 : 0)]);
    const jumps = findVmdDiscontinuities(
      motion({ 左腕: cut, センター: dense(60, (f) => [f * 0.01, 0]) }, 59),
    );
    expect(jumps.map((jump) => [jump.frame, jump.bone])).toEqual([[30, '左腕']]);
  });

  it('ignores a bone outside the semi-standard skeleton', () => {
    const cut = dense(60, (f) => [0, f >= 30 ? 1.2 : 0]);
    expect(findVmdDiscontinuities(motion({ 右胸上: cut }, 59))).toEqual([]);
  });
});
