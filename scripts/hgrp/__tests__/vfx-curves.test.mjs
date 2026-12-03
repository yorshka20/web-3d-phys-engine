import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { quat, vec3 } from 'gl-matrix';
import {
  evaluateCurve,
  evaluateGradient,
  minMaxCurve,
  minMaxGradient,
  mirrorPosition,
  mirrorQuat,
  negateCurve,
  parseUnityJson,
  stableSeed,
  unityEulerToQuat,
  VFX_CURVE_SAMPLES,
} from '../vfx-curves.mjs';

const key = (time, value, inSlope, outSlope, extra = {}) => ({
  time,
  value,
  inSlope,
  outSlope,
  weightedMode: 0,
  inWeight: 1 / 3,
  outWeight: 1 / 3,
  ...extra,
});
const curve = (...keys) => ({ m_Curve: keys, m_PreInfinity: 2, m_PostInfinity: 2 });
const close = (actual, expected, eps = 1e-5) =>
  assert.ok(Math.abs(actual - expected) < eps, `${actual} != ${expected}`);

describe('AnimationCurve', () => {
  it('evaluates unweighted segments as Hermite', () => {
    close(evaluateCurve(curve(key(0, 0, 1, 1), key(1, 1, 1, 1)), 0.3), 0.3);
    // flat tangents: smoothstep
    close(evaluateCurve(curve(key(0, 0, 0, 0), key(1, 1, 0, 0)), 0.25), 0.15625);
    // slopes are per unit time: a segment over 2 s
    close(evaluateCurve(curve(key(0, 0, 0.5, 0.5), key(2, 1, 0.5, 0.5)), 1), 0.5);
  });

  it('solves weighted tangents for time before evaluating the value', () => {
    // lhs out weight 0.9 (weightedMode Out), rhs unweighted: x(u) is not u
    const w0 = 0.9;
    const w1 = 1 / 3;
    const c = curve(key(0, 0, 0, 2, { weightedMode: 2, outWeight: w0 }), key(1, 1, 0, 0));
    const u = 0.3;
    const b = (p0, p1, p2, p3) =>
      (1 - u) ** 3 * p0 + 3 * (1 - u) ** 2 * u * p1 + 3 * (1 - u) * u * u * p2 + u ** 3 * p3;
    const x = b(0, w0, 1 - w1, 1);
    const y = b(0, w0 * 2, 1, 1);
    close(evaluateCurve(c, x), y);
    // the weight is ignored when the key does not mark that side weighted
    const unweighted = curve(key(0, 0, 0, 2, { weightedMode: 1, outWeight: w0 }), key(1, 1, 0, 0));
    const hermite = curve(key(0, 0, 0, 2), key(1, 1, 0, 0));
    close(evaluateCurve(unweighted, 0.4), evaluateCurve(hermite, 0.4));
  });

  it('holds a stepped (infinite tangent) segment and clamps outside the keys', () => {
    const c = curve(key(0.2, 3, 0, 'Infinity'), key(0.8, 5, 0, 0));
    close(evaluateCurve(c, 0.5), 3);
    close(evaluateCurve(c, 0), 3);
    close(evaluateCurve(c, 1), 5);
  });

  it('wraps by m_PostInfinity (1 = repeat, 0 = ping-pong)', () => {
    const keys = [key(0, 0, 1, 1), key(0.5, 0.5, 1, 1)];
    close(evaluateCurve({ m_Curve: keys, m_PreInfinity: 2, m_PostInfinity: 1 }, 0.7), 0.2);
    close(evaluateCurve({ m_Curve: keys, m_PreInfinity: 2, m_PostInfinity: 0 }, 0.7), 0.3);
  });
});

describe('MinMaxCurve', () => {
  const ramp = curve(key(0, 0, 1, 1), key(1, 1, 1, 1));
  const flat = curve(key(0, 0.5, 0, 0));
  const source = { scalar: 2, minScalar: -1, maxCurve: ramp, minCurve: flat };

  it('mode 0: constant scalar', () => {
    assert.deepEqual(minMaxCurve({ ...source, minMaxState: 0 }), { kind: 'const', value: 2 });
  });
  it('mode 1: max curve times scalar', () => {
    const c = minMaxCurve({ ...source, minMaxState: 1 });
    assert.equal(c.kind, 'curve');
    assert.equal(c.scale, 2);
    assert.equal(c.samples.length, VFX_CURVE_SAMPLES);
    close(c.samples[0], 0);
    close(c.samples[VFX_CURVE_SAMPLES - 1], 1);
    close(c.samples[21], 21 / (VFX_CURVE_SAMPLES - 1));
  });
  it('mode 2: between the two curves', () => {
    const c = minMaxCurve({ ...source, minMaxState: 2 });
    assert.equal(c.kind, 'randomCurve');
    close(c.min[40], 0.5);
    close(c.max[40], 40 / (VFX_CURVE_SAMPLES - 1));
  });
  it('mode 3: between minScalar and scalar', () => {
    assert.deepEqual(minMaxCurve({ ...source, minMaxState: 3 }), {
      kind: 'randomConst',
      min: -1,
      max: 2,
    });
  });
  it('negates every kind', () => {
    assert.deepEqual(negateCurve({ kind: 'randomConst', min: -1, max: 2 }), {
      kind: 'randomConst',
      min: -2,
      max: 1,
    });
    assert.equal(negateCurve({ kind: 'curve', samples: [], scale: 3 }).scale, -3);
  });
});

describe('Gradient', () => {
  const gradient = (mode, colorKeys, alphaKeys) => {
    const g = { m_Mode: mode, m_NumColorKeys: colorKeys.length, m_NumAlphaKeys: alphaKeys.length };
    for (let i = 0; i < 8; i++) {
      const [ct, r, gg, b] = colorKeys[i] ?? [0, 0, 0, 0];
      const [at, a] = alphaKeys[i] ?? [0, 0];
      g[`key${i}`] = { r, g: gg, b, a };
      g[`ctime${i}`] = ct;
      g[`atime${i}`] = at;
    }
    return g;
  };
  // Unity GammaToLinearSpace(0.5)
  const half = 0.2140411;

  it('decodes 16-bit key times and blends in the stored values, then linearizes rgb', () => {
    const g = gradient(
      0,
      [
        [0, 0, 0, 0],
        [65535, 1, 1, 1],
      ],
      [
        [0, 1],
        [65535, 0],
      ],
    );
    const [r, gg, b, a] = evaluateGradient(g, 0.5);
    close(r, half);
    close(gg, half);
    close(b, half);
    close(a, 0.5);
  });

  it('holds the next key in fixed mode', () => {
    const g = gradient(
      1,
      [
        [32768, 1, 0, 0],
        [65535, 0, 0, 1],
      ],
      [[0, 1]],
    );
    assert.deepEqual(evaluateGradient(g, 0.25).slice(0, 3), [1, 0, 0]);
    assert.deepEqual(evaluateGradient(g, 0.75).slice(0, 3), [0, 0, 1]);
  });

  it('reads only the keys in use, in time order', () => {
    const g = gradient(
      0,
      [
        [65535, 0, 0, 0],
        [0, 1, 1, 1],
        [30000, 0.5, 0.5, 0.5],
      ],
      [[0, 1]],
    );
    g.m_NumColorKeys = 2;
    close(evaluateGradient(g, 0)[0], 1);
    close(evaluateGradient(g, 0.5)[0], half);
  });

  it('maps MinMaxGradient modes 0..4', () => {
    const color = { r: 0.5, g: 0.5, b: 0.5, a: 0.25 };
    const g = gradient(0, [[0, 1, 1, 1]], [[0, 1]]);
    const source = { minColor: color, maxColor: color, minGradient: g, maxGradient: g };
    const kinds = [0, 1, 2, 3, 4].map((m) => minMaxGradient({ ...source, minMaxState: m }).kind);
    assert.deepEqual(kinds, [
      'color',
      'gradient',
      'randomColor',
      'randomGradient',
      'randomFromGradient',
    ]);
    const c = minMaxGradient({ ...source, minMaxState: 0 }).color;
    close(c[0], half);
    close(c[3], 0.25);
    assert.equal(
      minMaxGradient({ ...source, minMaxState: 1 }).samples.length,
      VFX_CURVE_SAMPLES * 4,
    );
  });
});

describe('frame change', () => {
  const MIRROR = (v) => [-v[0], v[1], v[2]];
  const rotate = (q, v) => [...vec3.transformQuat(vec3.create(), v, q)];
  const closeVec = (a, b) => a.forEach((x, i) => close(x, b[i], 1e-4));

  it('mirrors a position in x', () => {
    assert.deepEqual(mirrorPosition([1, 2, 3]), [-1, 2, 3]);
  });

  it('mirrors a quaternion as M R M', () => {
    const q = quat.normalize(quat.create(), [0.3, -0.5, 0.2, 0.8]);
    const m = mirrorQuat([...q]);
    const v = [0.2, -0.7, 1.3];
    closeVec(rotate(m, v), MIRROR(rotate(q, MIRROR(v))));
  });

  it('builds Unity Euler rotations z, then x, then y', () => {
    closeVec(rotate(unityEulerToQuat([0, 0, 90]), [1, 0, 0]), [0, 1, 0]);
    closeVec(rotate(unityEulerToQuat([90, 0, 90]), [1, 0, 0]), [0, 0, 1]);
    closeVec(rotate(unityEulerToQuat([90, 90, 0]), [0, 1, 0]), [1, 0, 0]);
  });

  it('mirrors an Euler rotation by keeping x and negating y and z', () => {
    const e = [30, -50, 70];
    const mirrored = mirrorQuat(unityEulerToQuat(e));
    const direct = unityEulerToQuat([30, 50, -70]);
    const v = [0.4, 0.1, -0.9];
    closeVec(rotate(mirrored, v), rotate(direct, v));
  });
});

describe('Unity JSON', () => {
  it('keeps 64-bit PathIDs exact', () => {
    const text =
      '{"objects":{"3184295964748510061":{}},"p":{"m_FileID":0,"m_PathID":3184295964748510061},' +
      '"n":{"m_PathID": -8578023186354244755},"z":{"m_PathID":0}}';
    assert.notEqual(String(JSON.parse(text).p.m_PathID), '3184295964748510061');
    const parsed = parseUnityJson(text);
    assert.equal(parsed.p.m_PathID, '3184295964748510061');
    assert.ok(parsed.objects[parsed.p.m_PathID]);
    assert.equal(parsed.n.m_PathID, '-8578023186354244755');
    assert.equal(parsed.z.m_PathID, '0');
  });

  it('derives a stable seed', () => {
    assert.equal(stableSeed('P_x#0'), stableSeed('P_x#0'));
    assert.notEqual(stableSeed('P_x#0'), stableSeed('P_x#1'));
    assert.ok(stableSeed('P_x#0') >= 0 && stableSeed('P_x#0') < 2 ** 32);
  });
});
