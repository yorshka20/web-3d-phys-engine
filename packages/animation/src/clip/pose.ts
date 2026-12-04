import { mat4, quat } from 'gl-matrix';
import type { AnimationClip } from './types';
import type { AnimatedModel } from '../rig';
import { sampleAnimationSampler } from './sampler';
import { poseHumanoidBlend, poseHumanoidClip, writeHumanoidPose } from '../humanoid/binding';

/** A model's local pose: TRS per document node, flat. */
export interface LocalPose {
  translations: Float32Array; // 3 per node
  rotations: Float32Array; // 4 per node, quaternion xyzw
  scales: Float32Array; // 3 per node
}

const bindPoses = new WeakMap<AnimatedModel, LocalPose>();

/** The document's own node transforms (the pose a node no clip keys holds), cached per model. */
export function bindPoseOf(model: AnimatedModel): LocalPose {
  let pose = bindPoses.get(model);
  if (!pose) {
    const nodes = model.nodes ?? [];
    pose = {
      translations: new Float32Array(nodes.length * 3),
      rotations: new Float32Array(nodes.length * 4),
      scales: new Float32Array(nodes.length * 3),
    };
    for (let i = 0; i < nodes.length; i++) {
      pose.translations.set(nodes[i].translation, i * 3);
      pose.rotations.set(nodes[i].rotation, i * 4);
      pose.scales.set(nodes[i].scale, i * 3);
    }
    bindPoses.set(model, pose);
  }
  return pose;
}

/**
 * Writes `clip` at `time` over `pose`: a humanoid clip's body solved against the model's Avatar
 * first, then the clip's channels, so a bone keyed both ways takes the channel. Nodes the clip
 * does not key keep what `pose` held. Returns false when the clip is humanoid and the model
 * has no Avatar to solve it against (its body is left as it was).
 */
export function sampleClipPose(
  model: AnimatedModel,
  clip: AnimationClip,
  time: number,
  pose: LocalPose,
): boolean {
  let solved = true;
  if (clip.humanoid) {
    if (model.humanoid) {
      poseHumanoidClip(model.humanoid, clip.humanoid, time, pose.translations, pose.rotations);
    } else {
      solved = false;
    }
  }
  applyClipChannels(clip, time, pose);
  return solved;
}

// A clip's channels over `pose`; the nodes it does not key keep what `pose` held
function applyClipChannels(clip: AnimationClip, time: number, pose: LocalPose): void {
  for (const channel of clip.channels) {
    const sampler = clip.samplers[channel.sampler];
    if (!sampler || channel.path === 'weights') continue;
    const stride = channel.path === 'rotation' ? 4 : 3;
    const target =
      channel.path === 'rotation'
        ? pose.rotations
        : channel.path === 'translation'
          ? pose.translations
          : pose.scales;
    sampleAnimationSampler(
      sampler,
      time,
      stride,
      channel.path === 'rotation',
      target,
      channel.node * stride,
    );
  }
}

/**
 * Writes the two clips of a transition, each over its own pose, ready for blendLocalPoses: `from`
 * at `fromTime` into `fromPose`, `to` at `toTime` into `pose`. When both are humanoid their body
 * is blended in muscle space by `weight` and solved once into both poses (poseHumanoidBlend), so
 * only what their channels key is left to blend as TRS. Returns false when a humanoid clip has
 * no Avatar to solve against.
 */
export function sampleClipTransition(
  model: AnimatedModel,
  from: AnimationClip,
  fromTime: number,
  to: AnimationClip,
  toTime: number,
  weight: number,
  fromPose: LocalPose,
  pose: LocalPose,
): boolean {
  if (!(from.humanoid && to.humanoid && model.humanoid)) {
    const solvedFrom = sampleClipPose(model, from, fromTime, fromPose);
    return sampleClipPose(model, to, toTime, pose) && solvedFrom;
  }
  poseHumanoidBlend(
    model.humanoid,
    from.humanoid,
    fromTime,
    to.humanoid,
    toTime,
    weight,
    pose.translations,
    pose.rotations,
  );
  writeHumanoidPose(model.humanoid, fromPose.translations, fromPose.rotations);
  applyClipChannels(from, fromTime, fromPose);
  applyClipChannels(to, toTime, pose);
  return true;
}

const blendFrom = quat.create();
const blendTo = quat.create();

/**
 * `pose` = `fromPose` blended toward `pose` by `weight` (0 keeps `fromPose`): translations and
 * scales linearly, rotations by slerp — a transition's crossfade.
 */
export function blendLocalPoses(fromPose: LocalPose, pose: LocalPose, weight: number): void {
  const { translations, rotations, scales } = pose;
  for (let i = 0; i < translations.length; i++) {
    translations[i] += (translations[i] - fromPose.translations[i]) * (weight - 1);
    scales[i] += (scales[i] - fromPose.scales[i]) * (weight - 1);
  }
  for (let i = 0; i < rotations.length; i += 4) {
    quat.set(
      blendFrom,
      fromPose.rotations[i],
      fromPose.rotations[i + 1],
      fromPose.rotations[i + 2],
      fromPose.rotations[i + 3],
    );
    quat.set(blendTo, rotations[i], rotations[i + 1], rotations[i + 2], rotations[i + 3]);
    quat.slerp(blendTo, blendFrom, blendTo, weight);
    rotations.set(blendTo, i);
  }
}

/** The clip time `played` seconds of play reach: wrapped when looping, held at the end if not. */
export function clipTimeAt(clip: AnimationClip, played: number, loop: boolean): number {
  if (clip.duration <= 0) return 0;
  if (!loop) return Math.min(Math.max(played, 0), clip.duration);
  const wrapped = played % clip.duration;
  return wrapped < 0 ? wrapped + clip.duration : wrapped;
}

interface ModelScratch {
  parents: Int32Array;
  // A humanoid clip's solved body over the bind pose, and the clip and time it holds
  body: LocalPose;
  bodyClip: AnimationClip | undefined;
  bodyTime: number;
}

// A clip's TRS channels by the node they key
type ChannelsByNode = Map<number, AnimationClip['channels']>;

/**
 * Evaluates a node's model-space transform at any time of a clip, off to the side of the live
 * pose, with the same sampling a playing skeleton gets (bind pose, a humanoid clip's solved
 * body, then the clip's channels) but only along the node's parent chain: a mount is a dozen
 * nodes deep in a rig of hundreds, so evaluating it at every simulation step stays cheap. A
 * humanoid body is solved whole (the solver works on the full rig); the last solve is kept per
 * model, so several nodes asked for at the same time solve it once.
 */
export class ClipPoseSampler {
  private readonly models = new WeakMap<AnimatedModel, ModelScratch>();
  private readonly channels = new WeakMap<AnimationClip, ChannelsByNode>();
  private readonly local = mat4.create();
  private readonly translation = new Float32Array(3);
  private readonly rotation = new Float32Array(4);
  private readonly scale = new Float32Array(3);

  /** Node `node`'s model-space matrix with `clip` at `time`, into `out`. */
  nodeMatrix(
    model: AnimatedModel,
    clip: AnimationClip,
    time: number,
    node: number,
    out: mat4,
  ): mat4 {
    const scratch = this.scratchOf(model);
    let base = bindPoseOf(model);
    if (clip.humanoid && model.humanoid) {
      if (scratch.bodyClip !== clip || scratch.bodyTime !== time) {
        scratch.body.translations.set(base.translations);
        scratch.body.rotations.set(base.rotations);
        scratch.body.scales.set(base.scales);
        poseHumanoidClip(
          model.humanoid,
          clip.humanoid,
          time,
          scratch.body.translations,
          scratch.body.rotations,
        );
        scratch.bodyClip = clip;
        scratch.bodyTime = time;
      }
      base = scratch.body;
    }
    const byNode = this.channelsOf(clip);
    // Up the chain, prepending each parent
    mat4.identity(out);
    for (let n = node; n >= 0; n = scratch.parents[n]) {
      this.translation.set(base.translations.subarray(n * 3, n * 3 + 3));
      this.rotation.set(base.rotations.subarray(n * 4, n * 4 + 4));
      this.scale.set(base.scales.subarray(n * 3, n * 3 + 3));
      for (const channel of byNode.get(n) ?? []) {
        const sampler = clip.samplers[channel.sampler];
        if (!sampler) continue;
        const rotation = channel.path === 'rotation';
        const target = rotation
          ? this.rotation
          : channel.path === 'translation'
            ? this.translation
            : this.scale;
        sampleAnimationSampler(sampler, time, rotation ? 4 : 3, rotation, target, 0);
      }
      mat4.fromRotationTranslationScale(this.local, this.rotation, this.translation, this.scale);
      mat4.multiply(out, this.local, out);
    }
    return out;
  }

  private channelsOf(clip: AnimationClip): ChannelsByNode {
    let byNode = this.channels.get(clip);
    if (!byNode) {
      byNode = new Map();
      for (const channel of clip.channels) {
        if (channel.path === 'weights') continue;
        const list = byNode.get(channel.node);
        if (list) list.push(channel);
        else byNode.set(channel.node, [channel]);
      }
      this.channels.set(clip, byNode);
    }
    return byNode;
  }

  private scratchOf(model: AnimatedModel): ModelScratch {
    let scratch = this.models.get(model);
    if (!scratch) {
      const nodes = model.nodes ?? [];
      const parents = new Int32Array(nodes.length).fill(-1);
      nodes.forEach((node, index) => {
        for (const child of node.children) parents[child] = index;
      });
      scratch = {
        parents,
        body: {
          translations: new Float32Array(nodes.length * 3),
          rotations: new Float32Array(nodes.length * 4),
          scales: new Float32Array(nodes.length * 3),
        },
        bodyClip: undefined,
        bodyTime: Number.NaN,
      };
      this.models.set(model, scratch);
    }
    return scratch;
  }
}
