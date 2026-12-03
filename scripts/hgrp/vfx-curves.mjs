/**
 * The Unity value types of an effect prefab, turned into the engine's effect format
 * (packages/renderer/src/assets/vfx/types.ts): AnimationCurve evaluation, MinMaxCurve /
 * MinMaxGradient baking, the Unity -> engine frame change, and a JSON reader that keeps
 * 64-bit PathIDs intact. Pure functions; vfx.mjs drives them.
 */

import { unityGammaToLinear } from '../../packages/renderer/src/material/hgrp/primitives.ts';
import { VFX_CURVE_SAMPLES } from '../../packages/renderer/src/assets/vfx/types.ts';

export { VFX_CURVE_SAMPLES };

// PPtr PathIDs are 64-bit integers written as JSON numbers; JSON.parse rounds anything past
// 2^53, so a PPtr would no longer find its object (the `objects` keys are strings already).
export function parseUnityJson(text) {
  return JSON.parse(text.replace(/("m_PathID"\s*:\s*)(-?\d+)/g, '$1"$2"'));
}

// The export writes non-finite floats as strings ("Infinity", "NaN")
export function num(value) {
  return typeof value === 'string' ? Number(value) : value;
}

// --- AnimationCurve ---------------------------------------------------------------------------

const WEIGHTED_IN = 1;
const WEIGHTED_OUT = 2;
// Unity's internal curve wrap modes (m_PreInfinity / m_PostInfinity)
const WRAP_PINGPONG = 0;
const WRAP_REPEAT = 1;

function bezier(p0, p1, p2, p3, u) {
  const v = 1 - u;
  return v * v * v * p0 + 3 * v * v * u * p1 + 3 * v * u * u * p2 + u * u * u * p3;
}

// Unity evaluates every segment as a cubic Bézier in (time, value) whose inner control points
// sit at the tangent weights (1/3 when a side is not weighted, which reduces to Hermite); time
// is not linear in the curve parameter once weights differ from 1/3, so the parameter is
// solved for first.
function segment(lhs, rhs, t) {
  const dt = rhs.time - lhs.time;
  const outSlope = num(lhs.outSlope);
  const inSlope = num(rhs.inSlope);
  if (dt <= 0 || !Number.isFinite(outSlope) || !Number.isFinite(inSlope)) return lhs.value;
  const w0 = lhs.weightedMode & WEIGHTED_OUT ? num(lhs.outWeight) : 1 / 3;
  const w1 = rhs.weightedMode & WEIGHTED_IN ? num(rhs.inWeight) : 1 / 3;
  const x = (t - lhs.time) / dt;
  let u = x;
  if (Math.abs(w0 - 1 / 3) > 1e-7 || Math.abs(w1 - 1 / 3) > 1e-7) {
    let lo = 0;
    let hi = 1;
    for (let i = 0; i < 48; i++) {
      u = (lo + hi) / 2;
      if (bezier(0, w0, 1 - w1, 1, u) < x) lo = u;
      else hi = u;
    }
  }
  return bezier(
    lhs.value,
    lhs.value + w0 * outSlope * dt,
    rhs.value - w1 * inSlope * dt,
    rhs.value,
    u,
  );
}

function wrapTime(t, start, end, mode) {
  const span = end - start;
  if (span <= 0) return start;
  if (mode === WRAP_REPEAT) return start + ((((t - start) % span) + span) % span);
  if (mode === WRAP_PINGPONG) {
    const phase = (((t - start) % (2 * span)) + 2 * span) % (2 * span);
    return start + (phase <= span ? phase : 2 * span - phase);
  }
  return Math.min(Math.max(t, start), end);
}

export function evaluateCurve(curve, t) {
  const keys = curve.m_Curve.map((key) => ({ ...key, time: num(key.time), value: num(key.value) }));
  if (keys.length === 0) return 0;
  if (keys.length === 1) return keys[0].value;
  const first = keys[0];
  const last = keys[keys.length - 1];
  if (t < first.time) t = wrapTime(t, first.time, last.time, curve.m_PreInfinity);
  else if (t > last.time) t = wrapTime(t, first.time, last.time, curve.m_PostInfinity);
  if (t <= first.time) return first.value;
  if (t >= last.time) return last.value;
  let i = 0;
  while (keys[i + 1].time < t) i++;
  return segment(keys[i], keys[i + 1], t);
}

export function sampleCurve(curve) {
  const samples = [];
  for (let i = 0; i < VFX_CURVE_SAMPLES; i++) {
    samples.push(round(evaluateCurve(curve, i / (VFX_CURVE_SAMPLES - 1))));
  }
  return samples;
}

// --- MinMaxCurve / MinMaxGradient --------------------------------------------------------------

// The source values are float32: seven significant digits keep them and keep the JSON short
export function round(value) {
  return Number.isFinite(value) ? Number(value.toPrecision(7)) : 0;
}

// minMaxState: 0 constant, 1 curve, 2 random between two curves, 3 random between two constants
export function minMaxCurve(source) {
  const scalar = round(num(source.scalar));
  switch (source.minMaxState) {
    case 0:
      return { kind: 'const', value: scalar };
    case 1:
      return { kind: 'curve', samples: sampleCurve(source.maxCurve), scale: scalar };
    case 2:
      return {
        kind: 'randomCurve',
        min: sampleCurve(source.minCurve),
        max: sampleCurve(source.maxCurve),
        scale: scalar,
      };
    case 3:
      return { kind: 'randomConst', min: round(num(source.minScalar)), max: scalar };
    default:
      throw new Error(`MinMaxCurve minMaxState ${source.minMaxState}`);
  }
}

export function negateCurve(curve) {
  switch (curve.kind) {
    case 'const':
      return { kind: 'const', value: -curve.value };
    case 'randomConst':
      return { kind: 'randomConst', min: -curve.max, max: -curve.min };
    default:
      return { ...curve, scale: -curve.scale };
  }
}

// Unity linearizes particle colors on the vertex in a linear-space project
// (ParticleSystemRenderer m_ApplyActiveColorSpace), alpha untouched.
function linearColor(r, g, b, a) {
  return [
    round(unityGammaToLinear(num(r))),
    round(unityGammaToLinear(num(g))),
    round(unityGammaToLinear(num(b))),
    round(num(a)),
  ];
}

const GRADIENT_FIXED = 1;

function keysOf(gradient, count, timeField, value) {
  const keys = [];
  for (let i = 0; i < count; i++) {
    keys.push({ time: gradient[`${timeField}${i}`] / 65535, value: value(gradient[`key${i}`]) });
  }
  return keys.sort((a, b) => a.time - b.time);
}

function evaluateKeys(keys, t, fixed, lerp) {
  if (keys.length === 0) return undefined;
  if (fixed) return (keys.find((key) => key.time >= t) ?? keys[keys.length - 1]).value;
  if (t <= keys[0].time) return keys[0].value;
  const last = keys[keys.length - 1];
  if (t >= last.time) return last.value;
  let i = 0;
  while (keys[i + 1].time < t) i++;
  const span = keys[i + 1].time - keys[i].time;
  return lerp(keys[i].value, keys[i + 1].value, span > 0 ? (t - keys[i].time) / span : 0);
}

// Gradient keys: key0..7 (rgba), ctime0..7 / atime0..7 in 0..65535, the first m_NumColorKeys /
// m_NumAlphaKeys of each in use; m_Mode 0 blends between keys, 1 holds a key's value back to
// the previous key. Gradient.Evaluate: the stored (sRGB) values, as they are.
export function evaluateGradientStored(gradient, t) {
  const fixed = gradient.m_Mode === GRADIENT_FIXED;
  const lerp = (a, b, f) => a.map((x, i) => x + (b[i] - x) * f);
  const colors = keysOf(gradient, gradient.m_NumColorKeys, 'ctime', (k) => [
    num(k.r),
    num(k.g),
    num(k.b),
  ]);
  const alphas = keysOf(gradient, gradient.m_NumAlphaKeys, 'atime', (k) => [num(k.a)]);
  const [r, g, b] = evaluateKeys(colors, t, fixed, lerp) ?? [1, 1, 1];
  const [a] = evaluateKeys(alphas, t, fixed, lerp) ?? [1];
  return [r, g, b, a];
}

// A particle color gradient, linearized the way the particle vertex color is
export function evaluateGradient(gradient, t) {
  return linearColor(...evaluateGradientStored(gradient, t));
}

export function sampleGradient(gradient) {
  const samples = [];
  for (let i = 0; i < VFX_CURVE_SAMPLES; i++) {
    samples.push(...evaluateGradient(gradient, i / (VFX_CURVE_SAMPLES - 1)));
  }
  return samples;
}

const colorOf = (c) => linearColor(c.r, c.g, c.b, c.a);

// minMaxState: 0 color, 1 gradient, 2 random between two colors, 3 random between two
// gradients, 4 random color from the gradient
export function minMaxGradient(source) {
  switch (source.minMaxState) {
    case 0:
      return { kind: 'color', color: colorOf(source.maxColor) };
    case 1:
      return { kind: 'gradient', samples: sampleGradient(source.maxGradient) };
    case 2:
      return { kind: 'randomColor', min: colorOf(source.minColor), max: colorOf(source.maxColor) };
    case 3:
      return {
        kind: 'randomGradient',
        min: sampleGradient(source.minGradient),
        max: sampleGradient(source.maxGradient),
      };
    case 4:
      return { kind: 'randomFromGradient', samples: sampleGradient(source.maxGradient) };
    default:
      throw new Error(`MinMaxGradient minMaxState ${source.minMaxState}`);
  }
}

// --- Frame change --------------------------------------------------------------------------------
// Unity is left-handed; the engine's frame is Unity's mirrored in x (the frame the export's FBX
// and OBJ files are written in, and attachments.mjs unityLocalToFbx).

export function vec3Of(v) {
  return [num(v.x ?? v.X), num(v.y ?? v.Y), num(v.z ?? v.Z)];
}

export function mirrorPosition([x, y, z]) {
  return [round(-x), round(y), round(z)];
}

export function mirrorQuat([x, y, z, w]) {
  return [round(x), round(-y), round(-z), round(w)];
}

function multiplyQuat(a, b) {
  const [ax, ay, az, aw] = a;
  const [bx, by, bz, bw] = b;
  return [
    aw * bx + ax * bw + ay * bz - az * by,
    aw * by - ax * bz + ay * bw + az * bx,
    aw * bz + ax * by - ay * bx + az * bw,
    aw * bw - ax * bx - ay * by - az * bz,
  ];
}

// Unity's Quaternion.Euler: z, then x, then y (degrees), in Unity's own frame
export function unityEulerToQuat([x, y, z]) {
  const half = Math.PI / 360;
  const qx = [Math.sin(x * half), 0, 0, Math.cos(x * half)];
  const qy = [0, Math.sin(y * half), 0, Math.cos(y * half)];
  const qz = [0, 0, Math.sin(z * half), Math.cos(z * half)];
  return multiplyQuat(multiplyQuat(qy, qx), qz);
}

// A rotation about x is unchanged by the mirror, one about y or z reverses
export function mirrorAngles({ x, y, z }) {
  return { x, y: negateCurve(y), z: negateCurve(z) };
}

// --- Seeds ---------------------------------------------------------------------------------------

// FNV-1a: a stable stand-in for Unity's per-play random seed
export function stableSeed(text) {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}
