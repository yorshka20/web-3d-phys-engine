import { quat, vec3 } from 'gl-matrix';
import { quatAt, vec3At } from '../math';
import type { LocalPose } from '../clip/pose';

// Per node and channel: x0, v0, a0, A, B, C, t1
const COEFFS = 7;
const EPSILON = 1e-6;

type Motion = Pick<LocalPose, 'translations' | 'rotations'>;

const offset = quat.create();
const older = quat.create();
const inverse = quat.create();
const rotated = quat.create();
const scratchAxis = vec3.create();
const scratchRotation = quat.create();

/**
 * Inertialization (Bollo, "Inertialization: High-Performance Animation Transitions in Gears of
 * War", GDC 2018): a transition that cuts to its target at once, the pose it cut away from
 * kept as an offset per node that decays to nothing along a quintic. The offset starts at the
 * last output's distance from the target and at the speed that output was moving with, and
 * reaches zero with no velocity and no acceleration, so the motion carries on where it was
 * going instead of snapping or sliding linearly into the target.
 *
 * Translation and rotation are inertialized (each as a magnitude along a fixed direction or
 * axis); scales take the target's.
 */
export class PoseInertializer {
  private readonly count: number;
  // The last two outputs and the time between them (0 when there is no second)
  private readonly last: Motion;
  private readonly before: Motion;
  private outputs = 0;
  private lastDelta = 0;

  private active = false;
  private elapsed = 0;
  private longest = 0;
  private readonly translationAxes: Float32Array;
  private readonly rotationAxes: Float32Array;
  private readonly translationCurves: Float64Array;
  private readonly rotationCurves: Float64Array;

  constructor(nodeCount: number) {
    this.count = nodeCount;
    const pose = (): Motion => ({
      translations: new Float32Array(nodeCount * 3),
      rotations: new Float32Array(nodeCount * 4),
    });
    this.last = pose();
    this.before = pose();
    this.translationAxes = new Float32Array(nodeCount * 3);
    this.rotationAxes = new Float32Array(nodeCount * 3);
    this.translationCurves = new Float64Array(nodeCount * COEFFS);
    this.rotationCurves = new Float64Array(nodeCount * COEFFS);
  }

  /** Whether an offset is still decaying. */
  get decaying(): boolean {
    return this.active;
  }

  /**
   * Takes `pose`, the graph's pose `delta` seconds after the last call, and writes the output
   * over it. `start` (AnimGraphInstance.takeInertialization) begins an inertialization of that
   * length from the last output, replacing any still decaying; 0 drops it and the history, a
   * jump nothing should be carried across.
   */
  apply(pose: LocalPose, delta: number, start?: number): void {
    if (start === 0) {
      this.active = false;
      this.outputs = 0;
    } else if (start !== undefined && this.outputs > 0) {
      this.begin(pose, start);
      this.elapsed = delta;
    } else if (this.active) {
      this.elapsed += delta;
    }
    if (this.active && this.elapsed >= this.longest) this.active = false;
    if (this.active) this.offset(pose);
    this.record(pose, delta);
  }

  private begin(target: LocalPose, duration: number): void {
    const { last, before, count } = this;
    // The speed of the offset over the last frame, where there was one
    const delta = this.outputs > 1 && this.lastDelta > 0 ? this.lastDelta : 0;
    this.longest = 0;
    for (let i = 0; i < count; i++) {
      const t = i * 3;
      const dx = last.translations[t] - target.translations[t];
      const dy = last.translations[t + 1] - target.translations[t + 1];
      const dz = last.translations[t + 2] - target.translations[t + 2];
      const x0 = Math.hypot(dx, dy, dz);
      let v0 = 0;
      if (x0 > EPSILON) {
        const ax = dx / x0;
        const ay = dy / x0;
        const az = dz / x0;
        this.translationAxes[t] = ax;
        this.translationAxes[t + 1] = ay;
        this.translationAxes[t + 2] = az;
        if (delta > 0) {
          const xb =
            (before.translations[t] - target.translations[t]) * ax +
            (before.translations[t + 1] - target.translations[t + 1]) * ay +
            (before.translations[t + 2] - target.translations[t + 2]) * az;
          v0 = (x0 - xb) / delta;
        }
      }
      this.fit(this.translationCurves, i, x0, v0, duration);

      const r = i * 4;
      quat.conjugate(inverse, target.rotations.subarray(r, r + 4));
      quat.multiply(offset, last.rotations.subarray(r, r + 4), inverse);
      if (offset[3] < 0) quat.scale(offset, offset, -1);
      const half = Math.hypot(offset[0], offset[1], offset[2]);
      const angle = 2 * Math.atan2(half, offset[3]);
      v0 = 0;
      if (angle > EPSILON) {
        const ax = offset[0] / half;
        const ay = offset[1] / half;
        const az = offset[2] / half;
        this.rotationAxes[t] = ax;
        this.rotationAxes[t + 1] = ay;
        this.rotationAxes[t + 2] = az;
        if (delta > 0) {
          quat.multiply(older, before.rotations.subarray(r, r + 4), inverse);
          if (quat.dot(older, offset) < 0) quat.scale(older, older, -1);
          // Its angle about the same axis: the twist part of the older offset
          const xb = 2 * Math.atan2(older[0] * ax + older[1] * ay + older[2] * az, older[3]);
          v0 = (angle - xb) / delta;
        }
      }
      this.fit(this.rotationCurves, i, angle > EPSILON ? angle : 0, v0, duration);
    }
    this.active = this.longest > 0;
  }

  /** The quintic from x0 at speed v0 to rest at 0 within `duration` (Bollo's fit). */
  private fit(curves: Float64Array, node: number, x0: number, v0: number, duration: number): void {
    const c = node * COEFFS;
    if (!(x0 > EPSILON)) {
      curves[c + 6] = 0;
      return;
    }
    // Moving away from the target would overshoot; past it the offset only decays
    v0 = Math.min(v0, 0);
    let t1 = duration;
    if (v0 < 0) t1 = Math.min(t1, (-5 * x0) / v0);
    const a0 = Math.max(0, (-8 * v0 * t1 - 20 * x0) / (t1 * t1));
    const t2 = t1 * t1;
    curves[c] = x0;
    curves[c + 1] = v0;
    curves[c + 2] = a0;
    curves[c + 3] = -(a0 * t2 + 6 * v0 * t1 + 12 * x0) / (2 * t2 * t2 * t1);
    curves[c + 4] = (3 * a0 * t2 + 16 * v0 * t1 + 30 * x0) / (2 * t2 * t2);
    curves[c + 5] = -(3 * a0 * t2 + 12 * v0 * t1 + 20 * x0) / (2 * t2 * t1);
    curves[c + 6] = t1;
    this.longest = Math.max(this.longest, t1);
  }

  private offset(pose: LocalPose): void {
    const t = this.elapsed;
    for (let i = 0; i < this.count; i++) {
      const v = i * 3;
      const x = this.at(this.translationCurves, i, t);
      if (x !== 0) {
        pose.translations[v] += this.translationAxes[v] * x;
        pose.translations[v + 1] += this.translationAxes[v + 1] * x;
        pose.translations[v + 2] += this.translationAxes[v + 2] * x;
      }
      const angle = this.at(this.rotationCurves, i, t);
      if (angle !== 0) {
        const r = i * 4;
        quat.setAxisAngle(offset, vec3At(scratchAxis, this.rotationAxes, v), angle);
        quat.multiply(rotated, offset, quatAt(scratchRotation, pose.rotations, r));
        pose.rotations.set(rotated, r);
      }
    }
  }

  private at(curves: Float64Array, node: number, t: number): number {
    const c = node * COEFFS;
    if (!(t < curves[c + 6])) return 0;
    return (
      ((((curves[c + 3] * t + curves[c + 4]) * t + curves[c + 5]) * t + curves[c + 2] / 2) * t +
        curves[c + 1]) *
        t +
      curves[c]
    );
  }

  private record(pose: LocalPose, delta: number): void {
    // A frame that moved no clock (paused) is the same instant: it replaces the last output
    if (delta > 0 && this.outputs > 0) {
      this.before.translations.set(this.last.translations);
      this.before.rotations.set(this.last.rotations);
      this.lastDelta = delta;
      this.outputs = Math.min(this.outputs + 1, 2);
    } else if (this.outputs === 0) {
      this.outputs = 1;
      this.lastDelta = 0;
    }
    this.last.translations.set(pose.translations);
    this.last.rotations.set(pose.rotations);
  }
}
