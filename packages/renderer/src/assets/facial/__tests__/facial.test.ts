import { mat4, quat, vec3 } from 'gl-matrix';
import { describe, expect, it } from 'vitest';
import type { GLTFModel } from '../../GltfModel';
import {
  applyBlinkWeights,
  applyFacialBlendShapes,
  applyFacialPose,
  attachFacialRig,
  clampFacialWeights,
  facialApplyWeight,
  facialClipWeights,
  type GLTFFacialClip,
} from '../facial';

// One face bone (node 1, under a root) with a rest rotation of 30° about X; two eye ctrls in the
// same region and one brow ctrl
const facialJson = {
  rig: 'test_rig',
  disableBlink: false,
  bones: [{ node: 'lid', t: [0, 1, 0], e: [30, 0, 0], s: [1, 1, 1] }],
  ctrls: {
    eye_normal_R_ctrl: { region: 'eyeR', bones: [] },
    eye_close_R_ctrl: { region: 'eyeR', bones: [[0, 0.01, 0, 0, 60, 0, 0, 0, -0.5, 0]] },
    brow_down_R_ctrl: { region: 'browR', bones: [[0, 0, -0.02, 0, 0, 0, 0, 0, 0, 0]] },
  },
  emotion: {
    name: 'idlea',
    pose: { eye_normal_R_ctrl: 1, brow_down_R_ctrl: 0.5 },
    blink: {
      interval: 3,
      intervalRandomRange: 1,
      speed: 1,
      duration: 0.5,
      sampleRate: 2,
      curves: { eye_close_R_ctrl: [0, 1] },
    },
  },
};

function model(
  lidBind: {
    t: [number, number, number];
    r: [number, number, number, number];
  } = bindMatchingRest(),
): GLTFModel {
  return {
    meshes: [],
    instances: [],
    roots: [0],
    nodes: [
      {
        name: 'root',
        translation: [0, 0, 0],
        rotation: [0, 0, 0, 1],
        scale: [1, 1, 1],
        children: [1],
      },
      {
        name: 'lid',
        translation: lidBind.t,
        rotation: lidBind.r,
        scale: [1, 1, 1],
        children: [],
      },
    ],
  };
}

function bindMatchingRest() {
  const r = quat.setAxisAngle(quat.create(), [1, 0, 0], Math.PI / 6);
  return {
    t: [0, 1, 0] as [number, number, number],
    r: [r[0], r[1], r[2], r[3]] as [number, number, number, number],
  };
}

const restRotation = () => quat.setAxisAngle(quat.create(), [1, 0, 0], Math.PI / 6);

function pose(rotation: quat = restRotation()) {
  return {
    t: new Float32Array([0, 0, 0, 0, 1, 0]),
    r: new Float32Array([0, 0, 0, 1, rotation[0], rotation[1], rotation[2], rotation[3]]),
    s: new Float32Array([1, 1, 1, 1, 1, 1]),
  };
}

// The pose buffers are Float32: acos near 1 turns their rounding into a few hundredths of a degree
const FLOAT32_DEGREES = 0.1;

const angleBetween = (a: ArrayLike<number>, b: ArrayLike<number>) =>
  (2 *
    Math.acos(Math.min(1, Math.abs(a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3]))) *
    180) /
  Math.PI;

describe('facial layer', () => {
  it('binds bones by node name and rejects a rig for another model', () => {
    const rig = attachFacialRig(model(), facialJson);
    expect(Array.from(rig.nodes)).toEqual([1]);
    expect(rig.pose[rig.ctrlIndex.get('eye_normal_R_ctrl')!]).toBe(1);
    expect(() =>
      attachFacialRig(model(), {
        ...facialJson,
        bones: [{ ...facialJson.bones[0], node: 'nope' }],
      }),
    ).toThrow(/no node nope/);
  });

  it('leaves an animated pose at rest untouched when no ctrl moves a bone', () => {
    const rig = attachFacialRig(model(), facialJson);
    const p = pose();
    applyFacialPose(rig, new Float32Array(rig.ctrlNames.length), 1, p.t, p.r, p.s);
    expect(Array.from(p.t.subarray(3))).toEqual([0, 1, 0]);
    expect(angleBetween(p.r.subarray(4), restRotation())).toBeLessThan(FLOAT32_DEGREES);
  });

  it('adds weighted offsets: translation and scale add, rotation adds in Euler space', () => {
    const rig = attachFacialRig(model(), facialJson);
    const weights = new Float32Array(rig.ctrlNames.length);
    weights[rig.ctrlIndex.get('eye_close_R_ctrl')!] = 0.5;
    const p = pose();
    applyFacialPose(rig, weights, 1, p.t, p.r, p.s);
    expect(p.t[3]).toBeCloseTo(0.005, 6);
    expect(p.s[4]).toBeCloseTo(0.75, 6);
    // 30° rest + 0.5 × 60° = 60° about X
    const expected = quat.setAxisAngle(quat.create(), [1, 0, 0], Math.PI / 3);
    expect(angleBetween(p.r.subarray(4), expected)).toBeLessThan(FLOAT32_DEGREES);
  });

  it('replaces the pose a body clip keys on a face bone', () => {
    const rig = attachFacialRig(model(), facialJson);
    const weights = new Float32Array(rig.ctrlNames.length);
    weights[rig.ctrlIndex.get('eye_close_R_ctrl')!] = 1;
    // The clip turns the lid to 75° and moves it: the rig's rest 30° + 60° wins
    const p = pose(quat.setAxisAngle(quat.create(), [1, 0, 0], (75 * Math.PI) / 180));
    p.t[4] = 3;
    p.s[4] = 2;
    applyFacialPose(rig, weights, 1, p.t, p.r, p.s);
    const expected = quat.setAxisAngle(quat.create(), [1, 0, 0], (90 * Math.PI) / 180);
    expect(angleBetween(p.r.subarray(4), expected)).toBeLessThan(FLOAT32_DEGREES);
    expect(p.t[4]).toBeCloseTo(1, 6);
    expect(p.s[4]).toBeCloseTo(0.5, 6);
  });

  it('leaves the body clip the face when the clip claims it (AnimEmotionWeight 1)', () => {
    const rig = attachFacialRig(model(), facialJson);
    const weights = new Float32Array(rig.ctrlNames.length);
    weights[rig.ctrlIndex.get('eye_close_R_ctrl')!] = 1;
    const clipQ = quat.setAxisAngle(quat.create(), [1, 0, 0], (75 * Math.PI) / 180);
    const p = pose(clipQ);
    p.t[4] = 3;
    p.s[4] = 2;
    applyFacialPose(rig, weights, facialApplyWeight(1), p.t, p.r, p.s);
    expect(angleBetween(p.r.subarray(4), clipQ)).toBeLessThan(FLOAT32_DEGREES);
    expect(p.t[4]).toBe(3);
    expect(p.s[4]).toBe(2);
  });

  it('blends partway as the client does: rotation lerped, translation and scale offset added', () => {
    const rig = attachFacialRig(model(), facialJson);
    const weights = new Float32Array(rig.ctrlNames.length);
    weights[rig.ctrlIndex.get('eye_close_R_ctrl')!] = 1;
    // Clip at 30° (the rig's rest), rig pose at 90°: halfway is 60°
    const p = pose();
    p.t[3] = 0.5;
    applyFacialPose(rig, weights, facialApplyWeight(0.5), p.t, p.r, p.s);
    const expected = quat.setAxisAngle(quat.create(), [1, 0, 0], Math.PI / 3);
    expect(angleBetween(p.r.subarray(4), expected)).toBeLessThan(FLOAT32_DEGREES);
    // The rig moves x by 0.01 and y-scale by -0.5 off its rest; half of each lands on the clip's
    expect(p.t[3]).toBeCloseTo(0.505, 6);
    expect(p.s[4]).toBeCloseTo(0.75, 6);
  });

  it("writes the rig's pose through the bone's and its parent's FBX -> glb frame change", () => {
    // The parent's glb frame is turned 90° about Z from its FBX frame, the bone's moved 2 cm
    // along its own Y and turned 90° about X
    const parentQ = quat.setAxisAngle(quat.create(), [0, 0, 1], Math.PI / 2);
    const ownQ = quat.setAxisAngle(quat.create(), [1, 0, 0], Math.PI / 2);
    const framedJson = {
      ...facialJson,
      bones: [
        {
          ...facialJson.bones[0],
          frame: [...ownQ, 0, 0.02, 0],
          parentFrame: [...parentQ, 0, 0, 0],
        },
      ],
    };
    const rig = attachFacialRig(model(), framedJson);
    const weights = new Float32Array(rig.ctrlNames.length);
    weights[rig.ctrlIndex.get('eye_close_R_ctrl')!] = 1;
    const p = pose();
    applyFacialPose(rig, weights, 1, p.t, p.r, p.s);
    // The FBX-local pose: t (0.01, 1, 0), 30° + 60° about X, s (1, 0.5, 1)
    const local = mat4.fromRotationTranslationScale(
      mat4.create(),
      quat.setAxisAngle(quat.create(), [1, 0, 0], Math.PI / 2),
      [0.01, 1, 0],
      [1, 0.5, 1],
    );
    const expected = mat4.create();
    mat4.invert(expected, mat4.fromQuat(mat4.create(), parentQ));
    mat4.multiply(expected, expected, local);
    mat4.multiply(
      expected,
      expected,
      mat4.fromRotationTranslation(mat4.create(), ownQ, [0, 0.02, 0]),
    );
    const t = mat4.getTranslation(vec3.create(), expected);
    for (let k = 0; k < 3; k++) expect(p.t[3 + k]).toBeCloseTo(t[k], 6);
    const r = mat4.getRotation(quat.create(), expected);
    expect(angleBetween(p.r.subarray(4), r)).toBeLessThan(FLOAT32_DEGREES);
    // The 0.5 on the FBX's Y lands on the glb frame's Z, which the 90° about X takes it to
    expect(Array.from(p.s.subarray(3)).map((v) => Number(v.toFixed(6)))).toEqual([1, 1, 0.5]);
  });

  it('replaces the regions a face clip keys and keeps the emotion elsewhere', () => {
    const rig = attachFacialRig(model(), facialJson);
    const clip: GLTFFacialClip = {
      clip: 'test',
      duration: 1,
      additive: false,
      override: false,
      pauseAutoBlink: true,
      curves: [
        {
          ctrl: 'eye_close_R_ctrl',
          sampler: {
            input: new Float32Array([0, 1]),
            output: new Float32Array([0, 1]),
            interpolation: 'LINEAR',
          },
        },
        {
          ctrl: 'not_on_this_rig',
          sampler: {
            input: new Float32Array([0]),
            output: new Float32Array([1]),
            interpolation: 'LINEAR',
          },
        },
      ],
    };
    const weights = new Float32Array(rig.ctrlNames.length);
    facialClipWeights(rig, clip, 0.25, weights);
    expect(weights[rig.ctrlIndex.get('eye_normal_R_ctrl')!]).toBe(0);
    expect(weights[rig.ctrlIndex.get('eye_close_R_ctrl')!]).toBeCloseTo(0.25, 6);
    expect(weights[rig.ctrlIndex.get('brow_down_R_ctrl')!]).toBe(0.5);
  });

  it('fades the blinking region out by its first curve, then sets the curves', () => {
    const rig = attachFacialRig(model(), facialJson);
    const weights = new Float32Array(rig.ctrlNames.length);
    facialClipWeights(rig, undefined, 0, weights);
    weights[rig.ctrlIndex.get('eye_close_R_ctrl')!] = 0.8;
    applyBlinkWeights(rig.blink!, 0.25, weights);
    expect(weights[rig.ctrlIndex.get('eye_close_R_ctrl')!]).toBeCloseTo(0.5, 6);
    expect(weights[rig.ctrlIndex.get('eye_normal_R_ctrl')!]).toBeCloseTo(0.5, 6);
    expect(weights[rig.ctrlIndex.get('brow_down_R_ctrl')!]).toBe(0.5);
  });

  it('clamps every ctrl but the shader ones to [0, 1]', () => {
    const json = structuredClone(facialJson);
    (json.ctrls as Record<string, { region: string; bones: number[][] }>).shader_ctrl = {
      region: 'shader',
      bones: [],
    };
    const rig = attachFacialRig(model(), json);
    const weights = new Float32Array(rig.ctrlNames.length);
    weights[rig.ctrlIndex.get('eye_close_R_ctrl')!] = 1.4;
    weights[rig.ctrlIndex.get('brow_down_R_ctrl')!] = -0.3;
    weights[rig.ctrlIndex.get('shader_ctrl')!] = 2;
    clampFacialWeights(rig, weights);
    expect(weights[rig.ctrlIndex.get('eye_close_R_ctrl')!]).toBe(1);
    expect(weights[rig.ctrlIndex.get('brow_down_R_ctrl')!]).toBe(0);
    expect(weights[rig.ctrlIndex.get('shader_ctrl')!]).toBe(2);
  });

  it('drives a blendshape on every mesh that carries the target, adding ctrl contributions', () => {
    type Shapes = { blendShapes?: { target: string; maxWeight: number }[] };
    const json = structuredClone(facialJson);
    const ctrls = json.ctrls as Record<string, Shapes>;
    ctrls.eye_close_R_ctrl.blendShapes = [{ target: 'brow_R_max', maxWeight: 1 }];
    ctrls.brow_down_R_ctrl.blendShapes = [{ target: 'brow_R_max', maxWeight: 0.5 }];
    const browMesh = (targetNames: string[]) => ({
      name: 'brow',
      primitives: [],
      weights: new Float32Array(targetNames.length),
      targetNames,
    });
    const m = model();
    // Instance 1 has no targets; the target sits at index 0 on mesh 0 and index 1 on mesh 2
    m.meshes = [
      browMesh(['brow_R_max']),
      { name: 'body', primitives: [] },
      browMesh(['other', 'brow_R_max']),
    ];
    m.instances = [0, 1, 2].map((meshIndex) => ({
      meshIndex,
      worldMatrix: new Float32Array(16),
      node: meshIndex,
    }));
    const rig = attachFacialRig(m, json);
    expect(rig.blendShapes).toHaveLength(4);

    const weights = new Float32Array(rig.ctrlNames.length);
    weights[rig.ctrlIndex.get('eye_close_R_ctrl')!] = 0.6;
    weights[rig.ctrlIndex.get('brow_down_R_ctrl')!] = 0.4;
    const morph = [new Float32Array(1), undefined, new Float32Array([0.1, 0])];
    applyFacialBlendShapes(rig, weights, 1, morph);
    expect(morph[0]![0]).toBeCloseTo(0.6 + 0.4 * 0.5, 6);
    expect(Array.from(morph[2]!)).toEqual([expect.closeTo(0.1, 6), expect.closeTo(0.8, 6)]);

    const off = [new Float32Array(1), undefined, new Float32Array([0.1, 0])];
    applyFacialBlendShapes(rig, weights, facialApplyWeight(1), off);
    expect(off[0]![0]).toBe(0);
  });
});
