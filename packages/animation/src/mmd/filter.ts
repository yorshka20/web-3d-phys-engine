import { quat, vec3 } from 'gl-matrix';
import { sampleVmdBone } from './sample';
import { MMD_SEMI_STANDARD } from './skeleton';
import type { VmdBoneTrack, VmdMotion } from './vmd';

// Control points of a straight segment: the curve is the line y = x
const LINEAR_CURVE = [0.25, 0.25, 0.75, 0.75];

/**
 * The motion with every bone track resampled at each whole frame and low-passed by a zero-phase
 * Gaussian of `sigma` frames (rotations on one hemisphere, averaged and renormalized). Smoothing
 * the tracks before evaluation, not the evaluated pose, keeps the IK exact: the feet follow the
 * smoothed targets. Morph and IK tracks are kept as they are.
 */
export function smoothVmdMotion(motion: VmdMotion, sigma: number): VmdMotion {
  if (sigma <= 0) return motion;
  const radius = Math.ceil(sigma * 3);
  const kernel = Float64Array.from({ length: 2 * radius + 1 }, (_, k) =>
    Math.exp(-((k - radius) ** 2) / (2 * sigma * sigma)),
  );
  const count = Math.floor(motion.frameCount) + 1;
  const bones = new Map<string, VmdBoneTrack>();
  for (const [name, track] of motion.bones) {
    bones.set(name, track.frames.length < 2 ? track : smoothTrack(track, count, kernel));
  }
  return { ...motion, bones };
}

function smoothTrack(track: VmdBoneTrack, count: number, kernel: Float64Array): VmdBoneTrack {
  const translations = new Float32Array(count * 3);
  const rotations = new Float32Array(count * 4);
  const t = vec3.create();
  const q = quat.create();
  for (let f = 0; f < count; f++) {
    sampleVmdBone(track, f, t, q);
    // Each sample on the hemisphere of the one before, so the averages do not cancel
    if (f > 0 && quatDot(rotations, f - 1, q) < 0) quat.scale(q, q, -1);
    translations.set(t, f * 3);
    rotations.set(q, f * 4);
  }
  const radius = (kernel.length - 1) / 2;
  const out: VmdBoneTrack = {
    frames: Float32Array.from({ length: count }, (_, f) => f),
    translations: new Float32Array(count * 3),
    rotations: new Float32Array(count * 4),
    curves: new Float32Array(count * 16),
  };
  for (let f = 0; f < count; f++) {
    let weight = 0;
    const sum = [0, 0, 0, 0, 0, 0, 0];
    for (let k = -radius; k <= radius; k++) {
      const g = Math.min(count - 1, Math.max(0, f + k));
      const w = kernel[k + radius];
      weight += w;
      for (let c = 0; c < 3; c++) sum[c] += w * translations[g * 3 + c];
      for (let c = 0; c < 4; c++) sum[3 + c] += w * rotations[g * 4 + c];
    }
    for (let c = 0; c < 3; c++) out.translations[f * 3 + c] = sum[c] / weight;
    quat.set(q, sum[3], sum[4], sum[5], sum[6]);
    quat.normalize(q, q);
    out.rotations.set(q, f * 4);
    for (let channel = 0; channel < 4; channel++)
      out.curves.set(LINEAR_CURVE, f * 16 + channel * 4);
  }
  return out;
}

function quatDot(values: Float32Array, i: number, q: quat): number {
  return (
    values[i * 4] * q[0] +
    values[i * 4 + 1] * q[1] +
    values[i * 4 + 2] * q[2] +
    values[i * 4 + 3] * q[3]
  );
}

/** A frame at which the motion itself jumps: a cut or a glitch in the data, not the retarget's. */
export interface VmdDiscontinuity {
  frame: number;
  // The semi-standard bone that jumps the most there, and by how much relative to its neighbours
  bone: string;
  ratio: number;
}

/**
 * The frames at which a semi-standard bone moves far more in one frame than around it: its
 * rotation step (or, for a bone keyed with translation, its translation step in units of
 * `MOVE_SCALE`) exceeds `JUMP_MIN` and `JUMP_RATIO` times the median step of the frames around.
 */
export function findVmdDiscontinuities(motion: VmdMotion): VmdDiscontinuity[] {
  const known = new Set(MMD_SEMI_STANDARD.map((bone) => bone.name));
  const count = Math.floor(motion.frameCount) + 1;
  const worst = new Map<number, VmdDiscontinuity>();
  const t = vec3.create();
  const q = quat.create();
  const previousT = vec3.create();
  const previousQ = quat.create();
  for (const [name, track] of motion.bones) {
    if (!known.has(name) || track.frames.length < 2) continue;
    const steps = new Float64Array(count);
    for (let f = 0; f < count; f++) {
      sampleVmdBone(track, f, t, q);
      if (f > 0) {
        const turn = 2 * Math.acos(Math.min(1, Math.abs(quat.dot(q, previousQ))));
        steps[f] = Math.max(turn, vec3.distance(t, previousT) / MOVE_SCALE);
      }
      vec3.copy(previousT, t);
      quat.copy(previousQ, q);
    }
    for (let f = 1; f < count; f++) {
      if (steps[f] < JUMP_MIN) continue;
      const around: number[] = [];
      for (let k = Math.max(1, f - WINDOW); k <= Math.min(count - 1, f + WINDOW); k++) {
        if (Math.abs(k - f) > 1) around.push(steps[k]);
      }
      around.sort((a, b) => a - b);
      const median = around.length > 0 ? around[around.length >> 1] : 0;
      const ratio = steps[f] / Math.max(median, 1e-3);
      if (ratio < JUMP_RATIO) continue;
      const seen = worst.get(f);
      if (!seen || seen.ratio < ratio) worst.set(f, { frame: f, bone: name, ratio });
    }
  }
  // A jump spread over neighbouring frames is one jump, reported at its worst frame
  const jumps: VmdDiscontinuity[] = [];
  let previous = -2;
  for (const jump of [...worst.values()].sort((a, b) => a.frame - b.frame)) {
    const last = jumps[jumps.length - 1];
    if (last && jump.frame === previous + 1) {
      if (jump.ratio > last.ratio) jumps[jumps.length - 1] = jump;
    } else jumps.push(jump);
    previous = jump.frame;
  }
  return jumps;
}

// One MMD unit of translation per frame weighs as a 10° turn per frame
const MOVE_SCALE = 1 / (10 * (Math.PI / 180));
const JUMP_MIN = 15 * (Math.PI / 180);
const JUMP_RATIO = 8;
const WINDOW = 6;
