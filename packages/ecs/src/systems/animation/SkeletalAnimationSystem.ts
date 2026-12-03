import { Mesh3DComponent } from '../../components/physics/mesh/Mesh3DComponent';
import { SkeletonComponent } from '../../components/rendering/SkeletonComponent';
import { SystemPriorities } from '@ecs/constants/systemPriorities';
import { System } from '@ecs/core/ecs/System';
import { GLTFAnimation, GLTFModel } from '@renderer/assets/GltfModel';
import { sampleGLTFSampler } from '@renderer/assets/gltfAnimations';
import { sampleClipParameters } from '@renderer/assets/clipParameters';
import { poseHumanoidClip } from '@renderer/assets/humanoid/binding';
import { resolveGLTFModel } from './skeletonModel';

/**
 * Samples glTF animation clips into per-entity local poses.
 *
 * Runs as a render system so it sits between the logic tick and the extraction in
 * WebGPURenderSystem: the palette SkeletonPoseSystem builds from this pose is read in the same
 * updateRender pass, in priority order, and never lags a frame behind the transforms it
 * accompanies. Layers that edit the local pose (FacialSystem) run between the two.
 *
 * Every frame starts from the bind pose: a node the clip does not key holds its own transform
 * (glTF's rule), and a layer added on top of the pose (the face) is never added to the previous
 * frame's result. The clip is applied at its current time whether or not it is playing.
 *
 * A clip's channels write local TRS by node. A humanoid clip (GLTFAnimation.humanoid) has no
 * channels for the body: its muscle curves are solved against the model's Avatar
 * (GLTFModel.humanoid, attachHumanoidRig) into the same buffers first, so the clip's own
 * channels — the secondary bones — compose under the solved body, and a bone keyed both ways
 * takes the channel.
 */
export class SkeletalAnimationSystem extends System {
  // Models a humanoid clip was asked to play on without an Avatar to solve it against; warned once
  private readonly unboundModels = new WeakSet<GLTFModel>();
  // The document's bind pose as flat buffers, copied into a skeleton at the start of each frame
  private readonly bindPoses = new WeakMap<
    GLTFModel,
    { translations: Float32Array; rotations: Float32Array; scales: Float32Array }
  >();

  constructor() {
    super('SkeletalAnimationSystem', SystemPriorities.ANIMATION, 'render');
  }

  update(deltaTime: number): void {
    const entities = this.world.getEntitiesWithComponents([SkeletonComponent, Mesh3DComponent]);

    for (const entity of entities) {
      const skeleton = entity.getComponent<SkeletonComponent>(SkeletonComponent.componentName);
      const model = resolveGLTFModel(entity);
      if (!skeleton || !model?.nodes || !model.roots) {
        continue;
      }

      if (!skeleton.initialized) {
        this.initializeSkeleton(skeleton, model);
      }

      const bind = this.bindPose(model);
      skeleton.translations!.set(bind.translations);
      skeleton.rotations!.set(bind.rotations);
      skeleton.scales!.set(bind.scales);
      model.instances.forEach((instance, i) => {
        const defaults = model.meshes[instance.meshIndex].weights;
        if (defaults) skeleton.morphWeights[i]!.set(defaults);
      });

      let clip = model.animations?.[skeleton.clipIndex];
      if (clip && skeleton.playing) {
        const delta = deltaTime * skeleton.speed;
        const time = skeleton.time + delta;
        const cue = skeleton.next;
        const next = cue && model.animations?.[cue.clipIndex];
        if (!skeleton.loop && cue && next && time >= clip.duration) {
          // The time past the end carries into the next clip, so the handover holds no frame
          skeleton.clipIndex = cue.clipIndex;
          skeleton.loop = cue.loop;
          skeleton.next = undefined;
          skeleton.time = this.advanceTime(time - clip.duration, next, skeleton.loop);
          clip = next;
        } else {
          skeleton.advance(this.advanceTime(time, clip, skeleton.loop), delta);
        }
      }
      if (clip) {
        this.applyClip(skeleton, clip, model);
      }
    }
  }

  private bindPose(model: GLTFModel) {
    let pose = this.bindPoses.get(model);
    if (!pose) {
      const nodes = model.nodes!;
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
      this.bindPoses.set(model, pose);
    }
    return pose;
  }

  /**
   * Allocate the pose buffers. Deferred to the first update because the asset may still be
   * loading when the entity is created; their sizes come from the document's node and joint
   * counts.
   */
  private initializeSkeleton(skeleton: SkeletonComponent, model: GLTFModel): void {
    const count = model.nodes!.length;

    skeleton.translations = new Float32Array(count * 3);
    skeleton.rotations = new Float32Array(count * 4);
    skeleton.scales = new Float32Array(count * 3);
    skeleton.worldMatrices = new Float32Array(count * 16);

    skeleton.palettes = (model.skins ?? []).map(
      (skin) => new Float32Array(skin.joints.length * 16),
    );
    skeleton.morphWeights = model.instances.map((instance) => {
      const defaults = model.meshes[instance.meshIndex].weights;
      return defaults && new Float32Array(defaults.length);
    });
  }

  private advanceTime(time: number, clip: GLTFAnimation, loop: boolean): number {
    if (clip.duration <= 0) {
      return 0;
    }
    if (!loop) {
      return Math.min(time, clip.duration);
    }
    // Modulo rather than subtraction: a large dt (tab regains focus) must not leave the
    // clock beyond the clip
    const wrapped = time % clip.duration;
    return wrapped < 0 ? wrapped + clip.duration : wrapped;
  }

  private applyClip(skeleton: SkeletonComponent, clip: GLTFAnimation, model: GLTFModel): void {
    if (clip.humanoid) {
      if (model.humanoid) {
        poseHumanoidClip(
          model.humanoid,
          clip.humanoid,
          skeleton.time,
          skeleton.translations!,
          skeleton.rotations!,
        );
      } else if (!this.unboundModels.has(model)) {
        this.unboundModels.add(model);
        console.warn(
          `[SkeletalAnimationSystem] humanoid clip ${clip.name} plays on a model without an Avatar binding: only its secondary bones move`,
        );
      }
    }
    sampleClipParameters(clip.parameters, skeleton.time, skeleton.parameters);
    for (const channel of clip.channels) {
      const sampler = clip.samplers[channel.sampler];
      if (!sampler || channel.path === 'weights') {
        continue;
      }

      const stride = channel.path === 'rotation' ? 4 : 3;
      const target =
        channel.path === 'rotation'
          ? skeleton.rotations!
          : channel.path === 'translation'
            ? skeleton.translations!
            : skeleton.scales!;

      sampleGLTFSampler(
        sampler,
        skeleton.time,
        stride,
        channel.path === 'rotation',
        target,
        channel.node * stride,
      );
    }
  }
}
