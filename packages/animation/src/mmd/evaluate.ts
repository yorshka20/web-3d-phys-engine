import { quat, vec3 } from 'gl-matrix';
import type { MmdProxy } from './proxy';
import { sampleVmdBone, sampleVmdIk } from './sample';
import type { VmdBoneTrack, VmdIkTrack, VmdMotion } from './vmd';

/**
 * Poses a proxy skeleton from a motion, frame by frame. A bone's local rotation is its append
 * share, then its keyed rotation, then what the IK added; its translation is the keyed one in
 * metres. World poses are kept as rotation + position (the skeleton never scales).
 *
 * Order: every bone before the IK, then the IK bones in skeleton order (each solved as it is
 * reached), then the bones that read the IK's result (the D bones). Within a phase, parents come
 * before children.
 */
export interface MmdEvaluateOptions {
  /**
   * Soft IK for a bending chain (a leg), as a share of the chain's length: a target closer to
   * full reach than this is eased in, so the chain never quite straightens. Near full reach the
   * bend angle moves without bound per unit of target distance; easing the reach bounds it,
   * which is what keeps a knee from snapping straight and back. 0 solves to the exact target.
   */
  softIk?: number;
}

export class MmdPoseEvaluator {
  readonly worldRotations: Float32Array;
  readonly worldPositions: Float32Array;
  // Per bone the local rotation parts, read by the bones that append them
  private readonly keyed: Float32Array;
  private readonly appended: Float32Array;
  private readonly ik: Float32Array;
  private readonly translations: Float32Array;
  private readonly beforeIk: number[];
  private readonly afterIk: number[];
  private bound?: {
    motion: VmdMotion;
    tracks: (VmdBoneTrack | undefined)[];
    ik: (VmdIkTrack | undefined)[];
  };

  private readonly softIk: number;
  // Per IK bone with a bending link, the length of its chain at rest
  private readonly chainLength: Float32Array;

  constructor(
    readonly proxy: MmdProxy,
    options: MmdEvaluateOptions = {},
  ) {
    const n = proxy.bones.length;
    this.softIk = options.softIk ?? 0;
    this.chainLength = new Float32Array(n);
    proxy.bones.forEach((bone, i) => {
      if (!bone.ik?.links.some((link) => link.limitX)) return;
      let from = proxy.bones[bone.ik.effector].rest;
      let length = 0;
      for (const link of bone.ik.links) {
        const to = proxy.bones[link.bone].rest;
        length += vec3.distance(from, to);
        from = to;
      }
      this.chainLength[i] = length;
    });
    this.worldRotations = new Float32Array(n * 4);
    this.worldPositions = new Float32Array(n * 3);
    this.keyed = new Float32Array(n * 4);
    this.appended = new Float32Array(n * 4);
    this.ik = new Float32Array(n * 4);
    this.translations = new Float32Array(n * 3);
    this.beforeIk = [];
    this.afterIk = [];
    proxy.bones.forEach((bone, i) => (bone.afterIk ? this.afterIk : this.beforeIk).push(i));
  }

  /** Poses the proxy at `frame` (fractional, 30 per second) of `motion`. */
  evaluate(motion: VmdMotion, frame: number): void {
    const { tracks, ik } = this.bind(motion);
    const bones = this.proxy.bones;
    const unit = this.proxy.unit;
    for (let i = 0; i < bones.length; i++) {
      const track = tracks[i];
      if (track) {
        sampleVmdBone(track, frame, scratchT, scratchQ);
        this.translations[i * 3] = scratchT[0] * unit;
        this.translations[i * 3 + 1] = scratchT[1] * unit;
        this.translations[i * 3 + 2] = scratchT[2] * unit;
        this.keyed.set(scratchQ, i * 4);
      } else {
        this.translations.fill(0, i * 3, i * 3 + 3);
        this.keyed.set(IDENTITY, i * 4);
      }
      this.appended.set(IDENTITY, i * 4);
      this.ik.set(IDENTITY, i * 4);
    }
    for (const i of this.beforeIk) this.updateBone(i);
    for (const i of this.afterIk) {
      this.updateBone(i);
      const solver = bones[i].ik;
      const track = ik[i];
      if (solver && (!track || sampleVmdIk(track, frame))) this.solveIk(i);
    }
  }

  private bind(motion: VmdMotion) {
    if (this.bound?.motion !== motion) {
      const bones = this.proxy.bones;
      this.bound = {
        motion,
        tracks: bones.map((bone) => motion.bones.get(bone.name)),
        ik: bones.map((bone) => (bone.ik ? motion.ik.get(bone.name) : undefined)),
      };
    }
    return this.bound;
  }

  /** The bone's local rotation as its children see it. */
  localRotation(out: quat, i: number): quat {
    quat.set(
      out,
      this.appended[i * 4],
      this.appended[i * 4 + 1],
      this.appended[i * 4 + 2],
      this.appended[i * 4 + 3],
    );
    quat.multiply(out, out, quatOf(scratchA, this.keyed, i));
    return quat.multiply(out, out, quatOf(scratchA, this.ik, i));
  }

  // World pose of one bone from its parent's (append first: it reads another bone's local)
  private updateBone(i: number): void {
    const bone = this.proxy.bones[i];
    if (bone.append) {
      const share = this.localRotation(scratchB, bone.append.bone);
      const ratio = bone.append.ratio;
      quat.slerp(share, IDENTITY, share, Math.abs(ratio));
      if (ratio < 0) quat.invert(share, share);
      this.appended.set(share, i * 4);
    }
    const local = this.localRotation(scratchB, i);
    const offset = scratchT;
    vec3.set(
      offset,
      this.translations[i * 3],
      this.translations[i * 3 + 1],
      this.translations[i * 3 + 2],
    );
    const world = scratchC;
    if (bone.parent < 0) {
      vec3.add(offset, offset, bone.rest);
      quat.copy(world, local);
    } else {
      const parent = this.proxy.bones[bone.parent];
      vec3.add(offset, offset, bone.rest);
      vec3.subtract(offset, offset, parent.rest);
      const parentRotation = quatOf(scratchA, this.worldRotations, bone.parent);
      vec3.transformQuat(offset, offset, parentRotation);
      offset[0] += this.worldPositions[bone.parent * 3];
      offset[1] += this.worldPositions[bone.parent * 3 + 1];
      offset[2] += this.worldPositions[bone.parent * 3 + 2];
      quat.multiply(world, parentRotation, local);
    }
    this.worldPositions.set(offset, i * 3);
    this.worldRotations.set(world, i * 4);
  }

  // The bone and everything below it that is already posed in this phase
  private updateSubtree(i: number): void {
    this.updateBone(i);
    for (const child of this.proxy.bones[i].children) {
      if (!this.proxy.bones[child].afterIk) this.updateSubtree(child);
    }
  }

  /**
   * Cyclic coordinate descent. A link limited to its x axis (a knee) is not turned toward the
   * target — on a straight leg the effector and target directions coincide and give it no axis —
   * but bent to the angle at which the chain spans the target's distance from the next link.
   */
  private solveIk(i: number): void {
    const solver = this.proxy.bones[i].ik!;
    const target = vec3.fromValues(
      this.worldPositions[i * 3],
      this.worldPositions[i * 3 + 1],
      this.worldPositions[i * 3 + 2],
    );
    const effector = solver.effector;
    const length = this.chainLength[i];
    if (length > 0 && this.softIk > 0) {
      const root = solver.links[solver.links.length - 1].bone;
      softenReach(target, positionOf(scratchP, this.worldPositions, root), length, this.softIk);
    }
    for (let iteration = 0; iteration < solver.iterations; iteration++) {
      for (let l = 0; l < solver.links.length; l++) {
        const link = solver.links[l];
        if (link.limitX) {
          const root = solver.links[l + 1]?.bone;
          if (root !== undefined) this.bendToReach(link.bone, link.limitX, root, effector, target);
          continue;
        }
        const linkRotation = quatOf(scratchA, this.worldRotations, link.bone);
        const inverse = quat.invert(scratchB, linkRotation);
        const toEffector = vec3.subtract(
          scratchT,
          positionOf(scratchE, this.worldPositions, effector),
          positionOf(scratchP, this.worldPositions, link.bone),
        );
        const toTarget = vec3.subtract(scratchU, target, scratchP);
        vec3.transformQuat(toEffector, toEffector, inverse);
        vec3.transformQuat(toTarget, toTarget, inverse);
        if (vec3.length(toEffector) < 1e-8 || vec3.length(toTarget) < 1e-8) continue;
        vec3.normalize(toEffector, toEffector);
        vec3.normalize(toTarget, toTarget);
        const angle = Math.min(
          Math.acos(Math.min(1, Math.max(-1, vec3.dot(toEffector, toTarget)))),
          solver.maxAngle,
        );
        if (angle < 1e-6) continue;
        const axis = vec3.cross(scratchV, toEffector, toTarget);
        if (vec3.length(axis) < 1e-8) continue;
        vec3.normalize(axis, axis);
        const turn = quat.setAxisAngle(scratchC, axis, angle);
        const ik = quatOf(scratchD, this.ik, link.bone);
        quat.multiply(ik, ik, turn);
        quat.normalize(ik, ik);
        this.ik.set(ik, link.bone * 4);
        this.updateSubtree(link.bone);
      }
      if (vec3.distance(positionOf(scratchE, this.worldPositions, effector), target) < 1e-5) break;
    }
  }

  // Sets the link's x rotation so that |root → effector| equals |root → target|
  private bendToReach(
    link: number,
    limit: [number, number],
    root: number,
    effector: number,
    target: vec3,
  ): void {
    const pRoot = positionOf(scratchP, this.worldPositions, root);
    const pLink = positionOf(scratchE, this.worldPositions, link);
    const pEnd = positionOf(scratchU, this.worldPositions, effector);
    const a = vec3.distance(pRoot, pLink);
    const b = vec3.distance(pLink, pEnd);
    if (a < 1e-8 || b < 1e-8) return;
    const interior = (d: number) =>
      Math.acos(Math.min(1, Math.max(-1, (a * a + b * b - d * d) / (2 * a * b))));
    const reach = Math.min(a + b, Math.max(Math.abs(a - b), vec3.distance(pRoot, target)));
    // Bending further (more negative x) closes the interior angle by as much
    const delta = interior(reach) - interior(vec3.distance(pRoot, pEnd));
    const keyed = quatOf(scratchA, this.keyed, link);
    const full = quat.multiply(scratchB, keyed, quatOf(scratchC, this.ik, link));
    const x = Math.min(limit[1], Math.max(limit[0], twistAngleX(full) + delta));
    const wanted = quat.setAxisAngle(scratchC, X_AXIS, x);
    const ik = quat.multiply(scratchD, quat.invert(scratchA, keyed), wanted);
    this.ik.set(ik, link * 4);
    this.updateSubtree(link);
  }
}

/**
 * Moves `target` toward `root` so that its distance d becomes, past L − s (L the chain length,
 * s = softness · L), L − s + s · (1 − e^(−(d − L + s) / s)): the same below that, approaching L
 * smoothly above it (the soft IK curve).
 */
function softenReach(target: vec3, root: vec3, length: number, softness: number): void {
  const soft = softness * length;
  const offset = vec3.subtract(scratchV, target, root);
  const distance = vec3.length(offset);
  const start = length - soft;
  if (distance <= start || distance < 1e-8) return;
  const eased = start + soft * (1 - Math.exp(-(distance - start) / soft));
  vec3.scaleAndAdd(target, root, offset, eased / distance);
}

// The rotation's angle about x (its twist about the x axis), in (-π, π]
function twistAngleX(q: quat): number {
  const angle = 2 * Math.atan2(q[0], q[3]);
  return angle > Math.PI ? angle - 2 * Math.PI : angle < -Math.PI ? angle + 2 * Math.PI : angle;
}

function quatOf(out: quat, values: Float32Array, i: number): quat {
  return quat.set(out, values[i * 4], values[i * 4 + 1], values[i * 4 + 2], values[i * 4 + 3]);
}

function positionOf(out: vec3, values: Float32Array, i: number): vec3 {
  return vec3.set(out, values[i * 3], values[i * 3 + 1], values[i * 3 + 2]);
}

const IDENTITY = quat.create();
const X_AXIS = vec3.fromValues(1, 0, 0);
const scratchA = quat.create();
const scratchB = quat.create();
const scratchC = quat.create();
const scratchD = quat.create();
const scratchQ = quat.create();
const scratchT = vec3.create();
const scratchU = vec3.create();
const scratchV = vec3.create();
const scratchE = vec3.create();
const scratchP = vec3.create();
