import { mat4, quat } from 'gl-matrix';
import type { GLTFAnimation, GLTFModel } from './GltfModel';
import { sampleGLTFSampler } from './gltfAnimations';
import { poseHumanoidClip } from './humanoid/binding';

/** A model's local pose: TRS per document node, flat. */
export interface LocalPose {
  translations: Float32Array; // 3 per node
  rotations: Float32Array; // 4 per node, quaternion xyzw
  scales: Float32Array; // 3 per node
}

const bindPoses = new WeakMap<GLTFModel, LocalPose>();

/** The document's own node transforms (the pose a node no clip keys holds), cached per model. */
export function bindPoseOf(model: GLTFModel): LocalPose {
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
  model: GLTFModel,
  clip: GLTFAnimation,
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
    sampleGLTFSampler(
      sampler,
      time,
      stride,
      channel.path === 'rotation',
      target,
      channel.node * stride,
    );
  }
  return solved;
}

/** The clip time `played` seconds of play reach: wrapped when looping, held at the end if not. */
export function clipTimeAt(clip: GLTFAnimation, played: number, loop: boolean): number {
  if (clip.duration <= 0) return 0;
  if (!loop) return Math.min(Math.max(played, 0), clip.duration);
  const wrapped = played % clip.duration;
  return wrapped < 0 ? wrapped + clip.duration : wrapped;
}

interface ModelScratch {
  parents: Int32Array;
  // A humanoid clip's solved body over the bind pose, and the clip and time it holds
  body: LocalPose;
  bodyClip: GLTFAnimation | undefined;
  bodyTime: number;
}

// A clip's TRS channels by the node they key
type ChannelsByNode = Map<number, GLTFAnimation['channels']>;

/**
 * Evaluates a node's model-space transform at any time of a clip, off to the side of the live
 * pose, with the same sampling a playing skeleton gets (bind pose, a humanoid clip's solved
 * body, then the clip's channels) but only along the node's parent chain: a mount is a dozen
 * nodes deep in a rig of hundreds, so evaluating it at every simulation step stays cheap. A
 * humanoid body is solved whole (the solver works on the full rig); the last solve is kept per
 * model, so several nodes asked for at the same time solve it once.
 */
export class ClipPoseSampler {
  private readonly models = new WeakMap<GLTFModel, ModelScratch>();
  private readonly channels = new WeakMap<GLTFAnimation, ChannelsByNode>();
  private readonly local = mat4.create();
  private readonly translation = new Float32Array(3);
  private readonly rotation = new Float32Array(4);
  private readonly scale = new Float32Array(3);

  /** Node `node`'s model-space matrix with `clip` at `time`, into `out`. */
  nodeMatrix(model: GLTFModel, clip: GLTFAnimation, time: number, node: number, out: mat4): mat4 {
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
        sampleGLTFSampler(sampler, time, rotation ? 4 : 3, rotation, target, 0);
      }
      mat4.fromRotationTranslationScale(
        this.local,
        this.rotation as unknown as quat,
        this.translation,
        this.scale,
      );
      mat4.multiply(out, this.local, out);
    }
    return out;
  }

  private channelsOf(clip: GLTFAnimation): ChannelsByNode {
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

  private scratchOf(model: GLTFModel): ModelScratch {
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
