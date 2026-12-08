import { quat, vec3 } from 'gl-matrix';
import { describe, expect, it } from 'vitest';
import { MmdPoseEvaluator } from '../evaluate';
import { buildMmdProxy, MMD_REFERENCE_LEG_HEIGHT, type MmdProxy } from '../proxy';
import type { VmdBoneTrack, VmdMotion } from '../vmd';

// A figure in MMD's axes (facing -z), metres: legs 0.9 m, arms horizontal
const JOINTS: Record<string, [number, number, number]> = {
  下半身: [0, 1, 0],
  上半身: [0, 1, 0],
  上半身2: [0, 1.2, 0],
  首: [0, 1.45, 0],
  頭: [0, 1.55, 0],
  左足: [0.1, 0.9, 0],
  左ひざ: [0.1, 0.5, 0],
  左足首: [0.1, 0.1, 0],
  左つま先: [0.1, 0, -0.15],
  右足: [-0.1, 0.9, 0],
  右ひざ: [-0.1, 0.5, 0],
  右足首: [-0.1, 0.1, 0],
  右つま先: [-0.1, 0, -0.15],
  左肩: [0.05, 1.4, 0],
  左腕: [0.15, 1.4, 0],
  左ひじ: [0.4, 1.4, 0],
  左手首: [0.65, 1.4, 0],
  右肩: [-0.05, 1.4, 0],
  右腕: [-0.15, 1.4, 0],
  右ひじ: [-0.4, 1.4, 0],
  右手首: [-0.65, 1.4, 0],
};

function proxy(): MmdProxy {
  return buildMmdProxy((name) => {
    const p = JOINTS[name];
    return p && vec3.fromValues(...p);
  });
}

function track(keys: { frame: number; t?: number[]; r?: number[] }[]): VmdBoneTrack {
  const linear = [20, 20, 107, 107].map((v) => v / 127);
  return {
    frames: Float32Array.from(keys, (key) => key.frame),
    translations: Float32Array.from(keys.flatMap((key) => key.t ?? [0, 0, 0])),
    rotations: Float32Array.from(keys.flatMap((key) => key.r ?? [0, 0, 0, 1])),
    curves: Float32Array.from(keys.flatMap(() => [...linear, ...linear, ...linear, ...linear])),
  };
}

function motion(bones: Record<string, VmdBoneTrack>, ik: Record<string, boolean> = {}): VmdMotion {
  return {
    name: 'test',
    bones: new Map(Object.entries(bones)),
    morphs: new Map(),
    ik: new Map(
      Object.entries(ik).map(([name, on]) => [
        name,
        { frames: new Float32Array([0]), enabled: new Uint8Array([on ? 1 : 0]) },
      ]),
    ),
    frameCount: 0,
  };
}

function position(evaluator: MmdPoseEvaluator, name: string): vec3 {
  const i = evaluator.proxy.index.get(name)!;
  return vec3.fromValues(
    ...(Array.from(evaluator.worldPositions.subarray(i * 3, i * 3 + 3)) as [
      number,
      number,
      number,
    ]),
  );
}

function rotation(evaluator: MmdPoseEvaluator, name: string): quat {
  const i = evaluator.proxy.index.get(name)!;
  return quat.fromValues(
    ...(Array.from(evaluator.worldRotations.subarray(i * 4, i * 4 + 4)) as [
      number,
      number,
      number,
      number,
    ]),
  );
}

function angle(a: quat, b: quat): number {
  return 2 * Math.acos(Math.min(1, Math.abs(quat.dot(a, b))));
}

describe('buildMmdProxy', () => {
  it('places the MMD-only bones from the target joints and scales by leg height', () => {
    const p = proxy();
    const at = (name: string, expected: number[]) =>
      expect(vec3.distance(p.bones[p.index.get(name)!].rest, expected as vec3)).toBeLessThan(1e-6);
    at('左足ＩＫ', JOINTS['左足首']);
    at('左足IK親', [0.1, 0, 0]);
    at('左足D', JOINTS['左足']);
    at('左肩C', JOINTS['左腕']);
    at('左腕捩', [0.275, 1.4, 0]);
    expect(p.unit).toBeCloseTo(0.9 / MMD_REFERENCE_LEG_HEIGHT, 6);
  });

  it('places the trunk extensions in series with the trunk', () => {
    const p = proxy();
    const parent = (name: string) => p.bones[p.bones[p.index.get(name)!].parent].name;
    expect(parent('グルーブ')).toBe('センター2');
    expect(parent('腰')).toBe('グルーブ2');
    expect(parent('上半身2')).toBe('上半身1');
    expect(vec3.distance(p.bones[p.index.get('上半身1')!].rest, [0, 1.1, 0])).toBeLessThan(1e-6);
  });
});

describe('MmdPoseEvaluator', () => {
  it('rests where the target stands', () => {
    const e = new MmdPoseEvaluator(proxy());
    e.evaluate(motion({}), 0);
    // Knees keep their least bend, so the IK holds the ankles a hair off a straight leg's rest
    for (const name of ['左足首', '右手首', '頭', '左足先EX']) {
      expect(
        vec3.distance(position(e, name), e.proxy.bones[e.proxy.index.get(name)!].rest),
      ).toBeLessThan(1e-4);
    }
  });

  it('moves the body by the centre bone in motion units', () => {
    const e = new MmdPoseEvaluator(proxy());
    e.evaluate(
      motion(
        { センター: track([{ frame: 0, t: [0, 0, 10] }]) },
        { 左足ＩＫ: false, 右足ＩＫ: false },
      ),
      0,
    );
    expect(position(e, '頭')[2]).toBeCloseTo(10 * e.proxy.unit, 6);
  });

  it('turns the arm chain about the upper arm and the shoulder cancel keeps the arm', () => {
    const e = new MmdPoseEvaluator(proxy());
    const down = quat.setAxisAngle(quat.create(), [0, 0, 1], -Math.PI / 2);
    e.evaluate(motion({ 左腕: track([{ frame: 0, r: Array.from(down) }]) }), 0);
    const wrist = position(e, '左手首');
    expect(wrist[0]).toBeCloseTo(0.15, 5);
    expect(wrist[1]).toBeCloseTo(1.4 - 0.5, 5);

    const raise = quat.setAxisAngle(quat.create(), [0, 0, 1], 0.3);
    e.evaluate(motion({ 左肩P: track([{ frame: 0, r: Array.from(raise) }]) }), 0);
    // The shoulder P bone lifts the shoulder; the arm's world rotation is cancelled back
    expect(angle(rotation(e, '左腕'), quat.create())).toBeLessThan(1e-5);
  });

  it('crouches on the leg IK: the ankles stay on their IK bones, knees bending forward', () => {
    const e = new MmdPoseEvaluator(proxy());
    const drop = 0.25 / e.proxy.unit;
    e.evaluate(motion({ センター: track([{ frame: 0, t: [0, -drop, 0] }]) }), 0);
    for (const s of ['左', '右']) {
      expect(vec3.distance(position(e, `${s}足首`), position(e, `${s}足ＩＫ`))).toBeLessThan(1e-3);
      // Knee ahead of the hip–ankle line (MMD's forward is -z)
      expect(position(e, `${s}ひざ`)[2]).toBeLessThan(-0.05);
      // The deform bones follow the solved legs
      expect(vec3.distance(position(e, `${s}足首D`), position(e, `${s}足首`))).toBeLessThan(1e-6);
    }
  });

  it('moves the body by a trunk extension the motion keys', () => {
    const e = new MmdPoseEvaluator(proxy());
    const shift = 0.1 / e.proxy.unit;
    e.evaluate(motion({ センター2: track([{ frame: 0, t: [shift, 0, 0] }]) }), 0);
    expect(position(e, '上半身')[0]).toBeCloseTo(0.1, 5);
  });

  it('keeps a knee bent under soft IK where the exact solve straightens it', () => {
    const lift = (soft: number) => {
      const e = new MmdPoseEvaluator(proxy(), { softIk: soft });
      // Hips raised just past full reach
      e.evaluate(motion({ センター: track([{ frame: 0, t: [0, 0.01 / e.proxy.unit, 0] }]) }), 0);
      const hip = position(e, '左足');
      const ankle = position(e, '左足首');
      return { e, reach: vec3.distance(hip, ankle) };
    };
    const exact = lift(0);
    const soft = lift(0.02);
    // Chain 0.8 m: exact stretches to (nearly) full length, soft stops short of it
    expect(exact.reach).toBeGreaterThan(0.799);
    expect(soft.reach).toBeLessThan(0.8 - 0.002);
    expect(soft.reach).toBeGreaterThan(0.8 - 0.016);
    expect(angle(rotation(soft.e, '左ひざ'), rotation(soft.e, '左足'))).toBeGreaterThan(
      angle(rotation(exact.e, '左ひざ'), rotation(exact.e, '左足')) + 0.05,
    );
  });

  it('leaves the legs to their keys while the IK is off', () => {
    const e = new MmdPoseEvaluator(proxy());
    const lift = quat.setAxisAngle(quat.create(), [1, 0, 0], 0.5);
    e.evaluate(
      motion({ 左足: track([{ frame: 0, r: Array.from(lift) }]) }, { 左足ＩＫ: false }),
      0,
    );
    expect(angle(rotation(e, '左足'), lift)).toBeLessThan(1e-5);
  });
});
