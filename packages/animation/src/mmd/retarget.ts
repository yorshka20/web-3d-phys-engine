import { mat4, quat, vec3 } from 'gl-matrix';
import type { AnimationClip, AnimationChannel, AnimationSampler } from '../clip/types';
import type { HumanoidRoot } from '../humanoid/humanoid';
import type { AnimatedModel } from '../rig';
import { restWorldMatrices } from '../rig';
import { MmdPoseEvaluator, type MmdEvaluateOptions } from './evaluate';
import { smoothVmdMotion } from './filter';
import { buildMmdProxy, toMmdSpace, type MmdProxy } from './proxy';
import { MMD_SEMI_STANDARD, mmdArmBones } from './skeleton';
import { VMD_FRAME_RATE, type VmdBoneTrack, type VmdMotion } from './vmd';

/**
 * The upper arm's angle below the horizontal in the rest pose motions are authored against
 * (measured on a semi-standard model: the 腕 → ひじ direction).
 */
export const MMD_REFERENCE_ARM_ANGLE = 35.1 * (Math.PI / 180);

/** What a model offers a motion: which of its nodes play which MMD bones. */
export interface MmdTarget {
  model: AnimatedModel;
  // MMD bone → node it drives; the node's rest position also places the proxy bone
  bones: Map<string, number>;
  // MMD bone → node that only places a proxy bone (a toe tip, say)
  anchors?: Map<string, number>;
  // The MMD bone whose world position the root node follows; the root is `bones.get(rootBone)`
  rootBone: string;
  // Nodes along a limb segment that take a share of its roll (twist bones)
  twists?: MmdTwist[];
}

/**
 * A node between two driven nodes of a limb, `from` and its child `to`, that rolls by `share` of
 * the roll `to` makes against `from` — the twist a motion keys on 腕捩 / 手捩, or a foot turning
 * on its calf — so the skin along the segment turns gradually instead of wringing at its end.
 * The node hangs under `from`, directly or under another twist node of the same segment.
 */
export interface MmdTwist {
  node: number;
  from: number;
  to: number;
  share: number;
}

// A twist node as posed: rolled about `axis` (its parent's frame) by `share` of the segment's roll
interface TwistNode {
  from: number;
  to: number;
  share: number;
  axis: vec3;
  // The segment's axis in `from`'s frame: the direction to `to`
  segment: vec3;
}

/**
 * Turns a posed proxy into the target's local pose. A driven node takes its MMD bone's world
 * rotation change on top of its own rest world rotation — after the arm's rest correction, which
 * turns the target's arm to the reference arm angle first, since a motion's arm rotations are
 * relative to that. Every other node keeps its rest local transform, and the root also takes
 * the proxy's root position.
 *
 * The motion's travel over the stage leaves the skeleton for the character's own frame
 * (AnimationClip.frame): the root's ground position and its turn about the vertical, relative
 * to the rest pose. The skeleton is posed in that frame, so the character's entity carries the
 * body — and what hangs on the entity's motion, the cloth's inertia, sees it move.
 */
export class MmdRetarget {
  readonly proxy: MmdProxy;
  readonly evaluator: MmdPoseEvaluator;
  // Nodes parents-first, with the MMD bone each drives (-1: none)
  private readonly order: number[];
  private readonly parents: Int32Array;
  private readonly driver: Int32Array;
  private readonly restLocal: Float32Array; // rotation per node
  private readonly restWorld: Float32Array; // rotation per node, arm correction included
  private readonly world: Float32Array; // rotation per node, this frame
  private readonly root: number;
  private readonly rootParentInverse = mat4.create();
  private readonly rootRest = vec3.create();
  private readonly uncarry = quat.create();
  readonly driven: number[];
  // Every node the retarget poses: the driven ones and the twist nodes
  readonly posed: number[];
  private readonly twists = new Map<number, TwistNode>();

  constructor(
    readonly target: MmdTarget,
    options: MmdEvaluateOptions = {},
  ) {
    const model = target.model;
    const nodes = model.nodes ?? [];
    const rest = restWorldMatrices(model);
    const position = (node: number) =>
      toMmdSpace(vec3.create(), rest.subarray(node * 16 + 12, node * 16 + 15));
    this.proxy = buildMmdProxy((name) => {
      const node = target.bones.get(name) ?? target.anchors?.get(name);
      return node === undefined ? undefined : position(node);
    });
    this.evaluator = new MmdPoseEvaluator(this.proxy, options);

    this.parents = new Int32Array(nodes.length).fill(-1);
    nodes.forEach((node, i) => node.children.forEach((child) => (this.parents[child] = i)));
    this.order = [];
    const visit = (i: number) => {
      this.order.push(i);
      nodes[i].children.forEach(visit);
    };
    (model.roots ?? []).forEach(visit);

    this.driver = new Int32Array(nodes.length).fill(-1);
    for (const [name, node] of target.bones) {
      const bone = this.proxy.index.get(name);
      if (bone !== undefined) this.driver[node] = bone;
    }
    this.driven = [...target.bones.values()].filter((node) => this.driver[node] >= 0);

    this.restLocal = new Float32Array(nodes.length * 4);
    this.restWorld = new Float32Array(nodes.length * 4);
    this.world = new Float32Array(nodes.length * 4);
    nodes.forEach((node, i) => this.restLocal.set(node.rotation, i * 4));
    for (let i = 0; i < nodes.length; i++) {
      mat4.getRotation(scratchQ, rest.subarray(i * 16, i * 16 + 16));
      this.restWorld.set(quat.normalize(scratchQ, scratchQ), i * 4);
    }
    for (const s of ['左', '右'] as const) this.correctArm(s, rest);

    for (const { node, from, to, share } of target.twists ?? []) {
      const parent = this.parents[node];
      if (this.driver[from] < 0 || this.driver[to] < 0 || this.parents[to] !== from) {
        throw new Error(`MmdRetarget: twist node ${node} spans no driven segment`);
      }
      if (parent < 0 || this.driver[node] >= 0) {
        throw new Error(`MmdRetarget: twist node ${node} is driven or hangs on nothing`);
      }
      // The roll's increment over the parent: the whole share under `from`, the rest of it under
      // another twist node of the segment
      const base =
        parent === from ? 0 : (target.twists!.find((t) => t.node === parent)?.share ?? 0);
      const segment = vec3.normalize(vec3.create(), nodes[to].translation as vec3);
      // The segment's axis carried from `from`'s frame into the parent's, at rest
      const relative = quat.multiply(
        quat.create(),
        quat.invert(quat.create(), restRotation(rest, parent)),
        restRotation(rest, from),
      );
      const axis = vec3.transformQuat(vec3.create(), segment, relative);
      this.twists.set(node, { from, to, share: share - base, axis, segment });
    }
    this.posed = [...this.driven, ...this.twists.keys()];

    const root = target.bones.get(target.rootBone);
    if (root === undefined)
      throw new Error(`MmdRetarget: the root bone ${target.rootBone} drives no node`);
    this.root = root;
    mat4.getTranslation(this.rootRest, rest.subarray(root * 16, root * 16 + 16));
    const parent = this.parents[root];
    if (parent >= 0)
      mat4.invert(this.rootParentInverse, rest.subarray(parent * 16, parent * 16 + 16));
  }

  // Turns the arm's driven nodes so the upper arm hangs at the reference angle
  private correctArm(s: '左' | '右', rest: Float32Array): void {
    const shoulder = this.target.bones.get(`${s}腕`);
    const elbow = this.target.bones.get(`${s}ひじ`);
    if (shoulder === undefined || elbow === undefined) return;
    const direction = vec3.subtract(
      vec3.create(),
      rest.subarray(elbow * 16 + 12, elbow * 16 + 15),
      rest.subarray(shoulder * 16 + 12, shoulder * 16 + 15),
    );
    vec3.normalize(direction, direction);
    const horizontal = Math.hypot(direction[0], direction[2]);
    if (horizontal < 1e-6) return;
    const reference = vec3.fromValues(
      (direction[0] / horizontal) * Math.cos(MMD_REFERENCE_ARM_ANGLE),
      -Math.sin(MMD_REFERENCE_ARM_ANGLE),
      (direction[2] / horizontal) * Math.cos(MMD_REFERENCE_ARM_ANGLE),
    );
    const correction = quat.rotationTo(quat.create(), direction, reference);
    for (const name of mmdArmBones(s)) {
      const node = this.target.bones.get(name);
      if (node === undefined) continue;
      const world = quat.multiply(scratchQ, correction, quatAt(scratchR, this.restWorld, node));
      this.restWorld.set(world, node * 4);
    }
  }

  // The driven node's world rotation this frame: its MMD bone's rotation change, mirrored into
  // the target's axes, on its rest; in the carried frame
  private drivenWorld(node: number, out: quat): quat {
    const { worldRotations } = this.evaluator;
    const bone = this.driver[node];
    quat.set(
      out,
      -worldRotations[bone * 4],
      -worldRotations[bone * 4 + 1],
      worldRotations[bone * 4 + 2],
      worldRotations[bone * 4 + 3],
    );
    quat.multiply(out, out, quatAt(scratchR, this.restWorld, node));
    return quat.multiply(out, this.uncarry, out);
  }

  // The twist node's share of the roll `to` makes on `from` this frame, about its axis
  private roll(twist: TwistNode, out: quat): quat {
    // The change of `to` against `from` since rest, in `from`'s frame
    const from = this.drivenWorld(twist.from, scratchA);
    const to = this.drivenWorld(twist.to, scratchB);
    const change = quat.multiply(scratchC, quat.invert(from, from), to);
    const restFrom = quatAt(scratchA, this.restWorld, twist.from);
    const restTo = quatAt(scratchB, this.restWorld, twist.to);
    const restChange = quat.multiply(scratchB, quat.invert(restFrom, restFrom), restTo);
    quat.multiply(change, change, quat.invert(restChange, restChange));
    if (change[3] < 0) quat.scale(change, change, -1);
    const along = vec3.dot(vec3.set(scratchV, change[0], change[1], change[2]), twist.segment);
    const angle = 2 * Math.atan2(along, change[3]);
    return quat.setAxisAngle(out, twist.axis, angle * twist.share);
  }

  /**
   * Poses the proxy at `frame` of `motion` and writes where it carries the character's frame
   * into `carried`, and, in that frame, the driven nodes' local rotations into `rotations`
   * (4 per node) and the root's local translation into `rootTranslation`.
   */
  pose(
    motion: VmdMotion,
    frame: number,
    rotations: Float32Array,
    rootTranslation: vec3,
    carried: HumanoidRoot,
  ): void {
    this.evaluator.evaluate(motion, frame);
    const { worldRotations, worldPositions } = this.evaluator;
    const rootBone = this.driver[this.root];
    // The root's position and its turn about the vertical (the twist of its rotation change)
    vec3.set(
      rootTranslation,
      worldPositions[rootBone * 3],
      worldPositions[rootBone * 3 + 1],
      -worldPositions[rootBone * 3 + 2],
    );
    vec3.set(
      carried.translation,
      rootTranslation[0] - this.rootRest[0],
      0,
      rootTranslation[2] - this.rootRest[2],
    );
    quat.set(
      carried.rotation,
      0,
      -worldRotations[rootBone * 4 + 1],
      0,
      worldRotations[rootBone * 4 + 3],
    );
    // One hemisphere for every sample, so consecutive keys interpolate the short way
    if (carried.rotation[3] < 0) quat.scale(carried.rotation, carried.rotation, -1);
    if (quat.length(carried.rotation) < 1e-6) quat.identity(carried.rotation);
    quat.normalize(carried.rotation, carried.rotation);
    quat.conjugate(this.uncarry, carried.rotation);
    for (const node of this.order) {
      const parent = this.parents[node];
      const bone = this.driver[node];
      const twist = this.twists.get(node);
      const world = scratchQ;
      if (bone >= 0) {
        this.drivenWorld(node, world);
      } else {
        // The roll first: it poses the segment's ends through the scratch `local` is read into
        if (twist) this.roll(twist, scratchT);
        const local = quatAt(scratchR, this.restLocal, node);
        if (twist) quat.multiply(local, scratchT, local);
        if (parent >= 0) quat.multiply(world, quatAt(scratchP, this.world, parent), local);
        else quat.copy(world, local);
      }
      this.world.set(world, node * 4);
      if (bone >= 0 || twist) {
        const local =
          parent >= 0
            ? quat.invert(scratchP, quatAt(scratchP, this.world, parent))
            : quat.identity(scratchP);
        quat.multiply(local, local, world);
        rotations.set(quat.normalize(local, local), node * 4);
      }
    }
    vec3.subtract(rootTranslation, rootTranslation, carried.translation);
    vec3.transformQuat(rootTranslation, rootTranslation, this.uncarry);
    vec3.transformMat4(rootTranslation, rootTranslation, this.rootParentInverse);
  }
}

function restRotation(rest: Float32Array, node: number): quat {
  const out = mat4.getRotation(quat.create(), rest.subarray(node * 16, node * 16 + 16));
  return quat.normalize(out, out);
}

function quatAt(out: quat, values: Float32Array, i: number): quat {
  return quat.set(out, values[i * 4], values[i * 4 + 1], values[i * 4 + 2], values[i * 4 + 3]);
}

/**
 * The motion's moving bones the semi-standard skeleton does not have (model-specific, not
 * played). Motions exported from a model key all of its bones; a bone whose keys never leave the
 * rest pose is left out, since nothing of it is lost.
 */
export function unplayedMmdBones(motion: VmdMotion): string[] {
  const known = new Set(MMD_SEMI_STANDARD.map((bone) => bone.name));
  return [...motion.bones]
    .filter(([name, track]) => !known.has(name) && moves(track))
    .map(([name]) => name);
}

function moves(track: VmdBoneTrack): boolean {
  const { rotations, translations } = track;
  for (let i = 0; i < translations.length; i++) if (Math.abs(translations[i]) > 1e-4) return true;
  for (let i = 3; i < rotations.length; i += 4) if (Math.abs(rotations[i]) < 1 - 1e-6) return true;
  return false;
}

export interface MmdBakeOptions extends MmdEvaluateOptions {
  name: string;
  sampleRate?: number;
  // The motion's tracks low-passed first (`smoothVmdMotion`): the Gaussian's sigma, in frames
  smoothing?: number;
}

/**
 * Bakes `motion` on `target` into a clip of the driven nodes' rotations, the root's
 * translation and the character's carried frame, sampled at `sampleRate` and played back
 * linearly.
 */
export function bakeMmdClip(
  target: MmdTarget,
  source: VmdMotion,
  options: MmdBakeOptions,
): AnimationClip {
  const retarget = new MmdRetarget(target, options);
  const motion = smoothVmdMotion(source, options.smoothing ?? 0);
  const sampleRate = options.sampleRate ?? VMD_FRAME_RATE;
  const duration = motion.frameCount / VMD_FRAME_RATE;
  const count = Math.max(1, Math.round(duration * sampleRate) + 1);
  const times = Float32Array.from({ length: count }, (_, k) => k / sampleRate);
  const nodeCount = target.model.nodes?.length ?? 0;
  const pose = new Float32Array(nodeCount * 4);
  const rotations = retarget.posed.map(() => new Float32Array(count * 4));
  const translations = new Float32Array(count * 3);
  const frameTranslations = new Float32Array(count * 3);
  const frameRotations = new Float32Array(count * 4);
  const rootTranslation = vec3.create();
  const carried: HumanoidRoot = { translation: vec3.create(), rotation: quat.create() };
  for (let k = 0; k < count; k++) {
    retarget.pose(motion, times[k] * VMD_FRAME_RATE, pose, rootTranslation, carried);
    frameTranslations.set(carried.translation, k * 3);
    frameRotations.set(carried.rotation, k * 4);
    retarget.posed.forEach((node, d) =>
      rotations[d].set(pose.subarray(node * 4, node * 4 + 4), k * 4),
    );
    translations.set(rootTranslation, k * 3);
  }
  const samplers: AnimationSampler[] = [];
  const channels: AnimationChannel[] = [];
  retarget.posed.forEach((node, d) => {
    channels.push({ node, path: 'rotation', sampler: samplers.length });
    samplers.push({ input: times, output: rotations[d], interpolation: 'LINEAR' });
  });
  channels.push({
    node: target.bones.get(target.rootBone)!,
    path: 'translation',
    sampler: samplers.length,
  });
  samplers.push({ input: times, output: translations, interpolation: 'LINEAR' });
  return {
    name: options.name,
    channels,
    samplers,
    frame: {
      translation: { input: times, output: frameTranslations, interpolation: 'LINEAR' },
      rotation: { input: times, output: frameRotations, interpolation: 'LINEAR' },
    },
    duration: Math.max(duration, 1 / VMD_FRAME_RATE),
    parameters: [],
    objects: { activation: [], blendShapes: [] },
    events: [],
    tags: new Set(['mmd']),
  };
}

const scratchQ = quat.create();
const scratchR = quat.create();
const scratchP = quat.create();
const scratchT = quat.create();
const scratchA = quat.create();
const scratchB = quat.create();
const scratchC = quat.create();
const scratchV = vec3.create();
