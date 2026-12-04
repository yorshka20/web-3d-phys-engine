import { Mesh3DComponent } from '../../components/physics/mesh/Mesh3DComponent';
import { AnimCurvesComponent } from '../../components/rendering/AnimCurvesComponent';
import {
  AnimatorStateComponent,
  type AnimatorStateExit,
} from '../../components/rendering/AnimatorStateComponent';
import {
  type SkeletonClipCue,
  SkeletonComponent,
} from '../../components/rendering/SkeletonComponent';
import { SystemPriorities } from '@ecs/constants/systemPriorities';
import { System } from '@ecs/core/ecs/System';
import { GLTFAnimation, GLTFModel } from '@renderer/assets/GltfModel';
import { applyClipObjects } from '@renderer/assets/clipObjects';
import { sampleClipParameters } from '@renderer/assets/clipParameters';
import {
  bindPoseOf,
  blendLocalPoses,
  clipTimeAt,
  type LocalPose,
  sampleClipPose,
  sampleClipTransition,
} from '@renderer/assets/clipPose';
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
 *
 * Beside the pose, the clips' Animator parameter curves go to the entity's AnimCurvesComponent.
 */
export class SkeletalAnimationSystem extends System {
  // Models a humanoid clip was asked to play on without an Avatar to solve it against; warned once
  private readonly unboundModels = new WeakSet<GLTFModel>();
  // The curves of an entity without AnimCurvesComponent: sampled and blended like any, read by no one
  private readonly unreadCurves = new Map<number, number>();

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
      const animator = entity.tryGetComponent(AnimatorStateComponent);

      const target: PoseTarget = {
        pose: {
          translations: skeleton.translations!,
          rotations: skeleton.rotations!,
          scales: skeleton.scales!,
        },
        active: skeleton.nodeActive!,
        weights: skeleton.morphWeights,
        curves: entity.tryGetComponent(AnimCurvesComponent)?.values ?? this.unreadCurves,
      };
      resetTarget(target, model);

      let clip = model.animations?.[skeleton.clipIndex];
      if (clip && skeleton.playing) {
        clip = this.advance(skeleton, clip, model, animator, deltaTime * skeleton.speed);
      }
      if (!clip) continue;

      const fade = skeleton.fade;
      const fromClip = fade && model.animations?.[fade.clipIndex];
      if (fade && fromClip) {
        const weight = Math.min(fade.progress / fade.duration, 1);
        const from = this.fadeTarget(skeleton, model);
        resetTarget(from, model);
        this.warnUnbound(
          sampleClipTransition(
            model,
            fromClip,
            fade.time,
            clip,
            skeleton.time,
            weight,
            from.pose,
            target.pose,
          ),
          model,
          clip,
        );
        this.applyMotion(from, fromClip, fade.time, fade.elapsed, model, animator);
        this.applyMotion(target, clip, skeleton.time, skeleton.elapsed, model, animator);
        blendTargets(from, target, weight);
      } else {
        this.warnUnbound(sampleClipPose(model, clip, skeleton.time, target.pose), model, clip);
        this.applyMotion(target, clip, skeleton.time, skeleton.elapsed, model, animator);
      }
    }
  }

  /**
   * Moves playback on by `delta` clip seconds and returns the clip playing after it: the cue's
   * clip once the cue is due. When the entity follows its Animator, the cue is the playing
   * state's exit-time transition, and taking it enters that transition's state.
   */
  private advance(
    skeleton: SkeletonComponent,
    clip: GLTFAnimation,
    model: GLTFModel,
    animator: AnimatorStateComponent | undefined,
    delta: number,
  ): GLTFAnimation {
    const exit = animator?.following ? animator.stateOf(clip.name)?.exit : undefined;
    if (exit && !skeleton.next) skeleton.next = cueOf(exit, clip, model, animator!);

    const time = skeleton.time + delta;
    const played = skeleton.elapsed + delta;
    const fade = skeleton.fade;
    const cue = skeleton.next;
    const next = cue && model.animations?.[cue.clipIndex];
    // Past the cue point by `overshoot`: the time past it carries into the next clip, so the
    // handover holds no frame
    const overshoot =
      cue?.at !== undefined ? played - cue.at : !skeleton.loop ? time - clip.duration : -1;
    if (!cue || !next || overshoot < 0) {
      // Playback looping a state whose motion does not loop is that state played again: it is
      // entered anew, so its clock (`elapsed`: its effects, its props' clips) starts over
      if (
        skeleton.loop &&
        clip.duration > 0 &&
        time >= clip.duration &&
        animator?.stateOf(clip.name)?.loop === false
      ) {
        skeleton.time = clipTimeAt(clip, time, true);
        return clip;
      }
      skeleton.advance(clipTimeAt(clip, time, skeleton.loop), delta);
      if (fade) {
        const fromClip = model.animations?.[fade.clipIndex];
        fade.progress += delta;
        fade.elapsed += delta;
        fade.time = fromClip ? clipTimeAt(fromClip, fade.time + delta, fade.loop) : 0;
        if (fade.progress >= fade.duration) skeleton.fade = undefined;
      }
      return clip;
    }

    const outgoing = {
      clipIndex: skeleton.clipIndex,
      loop: skeleton.loop,
      time: clipTimeAt(clip, time, skeleton.loop),
      elapsed: played,
    };
    skeleton.clipIndex = cue.clipIndex;
    skeleton.loop = cue.loop;
    skeleton.next = undefined;
    skeleton.time = clipTimeAt(next, (cue.offset ?? 0) + overshoot, cue.loop);
    if (cue.fade !== undefined && overshoot < cue.fade) {
      skeleton.fade = { ...outgoing, progress: overshoot, duration: cue.fade };
    }
    if (exit) {
      const entered = animator!.stateAt(exit.state);
      if (entered?.clip === next.name) animator!.enterState(exit.state);
    }
    return next;
  }

  // The playing state's prop layers and the clip's parameters and object curves, over `target`
  private applyMotion(
    target: PoseTarget,
    clip: GLTFAnimation,
    time: number,
    elapsed: number,
    model: GLTFModel,
    animator: AnimatorStateComponent | undefined,
  ): void {
    sampleClipParameters(clip.parameters, time, target.curves);
    applyObjects(target, clip, time, model);
    // The props' own Animators play the clips of the clip's chosen state, on the state's clock
    for (const layer of animator?.stateOf(clip.name)?.layers ?? []) {
      const layerClip = animationNamed(model, layer.clip);
      if (!layerClip) continue;
      // A layer's own Animator parameters are not the character's: only its pose and objects apply
      const layerTime = clipTimeAt(layerClip, elapsed * layer.speed, layer.loop);
      sampleClipPose(model, layerClip, layerTime, target.pose);
      applyObjects(target, layerClip, layerTime, model);
    }
  }

  private warnUnbound(solved: boolean, model: GLTFModel, clip: GLTFAnimation): void {
    if (solved || this.unboundModels.has(model)) return;
    this.unboundModels.add(model);
    console.warn(
      `[SkeletalAnimationSystem] humanoid clip ${clip.name} plays on a model without an Avatar binding: only its secondary bones move`,
    );
  }

  // The outgoing clip's pose of a crossfade, per skeleton
  private readonly fadeTargets = new WeakMap<SkeletonComponent, PoseTarget>();

  private fadeTarget(skeleton: SkeletonComponent, model: GLTFModel): PoseTarget {
    let target = this.fadeTargets.get(skeleton);
    const count = model.nodes!.length;
    if (!target || target.active.length !== count) {
      target = {
        pose: {
          translations: new Float32Array(count * 3),
          rotations: new Float32Array(count * 4),
          scales: new Float32Array(count * 3),
        },
        active: new Uint8Array(count),
        weights: skeleton.morphWeights.map(
          (weights) => weights && new Float32Array(weights.length),
        ),
        curves: new Map(),
      };
      this.fadeTargets.set(skeleton, target);
    }
    return target;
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
    skeleton.nodeActive = new Uint8Array(count).fill(1);

    skeleton.palettes = (model.skins ?? []).map(
      (skin) => new Float32Array(skin.joints.length * 16),
    );
    skeleton.morphWeights = model.instances.map((instance) => {
      const defaults = model.meshes[instance.meshIndex].weights;
      return defaults && new Float32Array(defaults.length);
    });
  }
}

// Animations by name, per model; rebuilt as clips are attached
const animationsByName = new WeakMap<GLTFModel, { count: number; byName: Map<string, number> }>();

function animationNamed(model: GLTFModel, name: string): GLTFAnimation | undefined {
  const animations = model.animations ?? [];
  let entry = animationsByName.get(model);
  if (!entry || entry.count !== animations.length) {
    entry = {
      count: animations.length,
      byName: new Map(animations.map((animation, index) => [animation.name, index])),
    };
    animationsByName.set(model, entry);
  }
  const index = entry.byName.get(name);
  return index === undefined ? undefined : animations[index];
}

// Mesh instances by the node referencing them, per model
const instancesByNode = new WeakMap<GLTFModel, Map<number, number[]>>();

function instancesOfNode(model: GLTFModel, node: number): readonly number[] {
  let byNode = instancesByNode.get(model);
  if (!byNode) {
    byNode = new Map();
    model.instances.forEach((instance, index) => {
      const list = byNode!.get(instance.node) ?? [];
      list.push(index);
      byNode!.set(instance.node, list);
    });
    instancesByNode.set(model, byNode);
  }
  return byNode.get(node) ?? [];
}

// What a clip writes: the local pose, object activity, morph weights and Animator parameter curves
interface PoseTarget {
  pose: LocalPose;
  active: Uint8Array;
  weights: (Float32Array | undefined)[];
  curves: Map<number, number>;
}

// Every frame starts from the bind pose, all objects active, the meshes' default weights
function resetTarget(target: PoseTarget, model: GLTFModel): void {
  const bind = bindPoseOf(model);
  target.pose.translations.set(bind.translations);
  target.pose.rotations.set(bind.rotations);
  target.pose.scales.set(bind.scales);
  target.active.fill(1);
  model.instances.forEach((instance, i) => {
    const defaults = model.meshes[instance.meshIndex].weights;
    if (defaults) target.weights[i]?.set(defaults);
  });
}

function applyObjects(
  target: PoseTarget,
  clip: GLTFAnimation,
  time: number,
  model: GLTFModel,
): void {
  if (clip.objects.activation.length === 0 && clip.objects.blendShapes.length === 0) return;
  applyClipObjects(clip.objects, time, target.active, (node) =>
    instancesOfNode(model, node).map((instance) => target.weights[instance]),
  );
}

/**
 * `target` = `from` crossfaded toward `target` by `weight`. Every animated value blends
 * linearly, a parameter one clip lacks at its default 0 (the controller's), and an object is
 * active where the blended activity is above 0.5 — so it switches with the dominant clip.
 */
function blendTargets(from: PoseTarget, target: PoseTarget, weight: number): void {
  blendLocalPoses(from.pose, target.pose, weight);
  for (let node = 0; node < target.active.length; node++) {
    target.active[node] =
      from.active[node] * (1 - weight) + target.active[node] * weight > 0.5 ? 1 : 0;
  }
  target.weights.forEach((weights, i) => {
    const fromWeights = from.weights[i];
    if (!weights || !fromWeights) return;
    for (let k = 0; k < weights.length; k++) {
      weights[k] = fromWeights[k] + (weights[k] - fromWeights[k]) * weight;
    }
  });
  for (const hash of new Set([...from.curves.keys(), ...target.curves.keys()])) {
    const a = from.curves.get(hash) ?? 0;
    const b = target.curves.get(hash) ?? 0;
    target.curves.set(hash, a + (b - a) * weight);
  }
}

// The cue an exit-time transition makes of the state playing `clip`; undefined until the clip
// of the state it enters is attached
function cueOf(
  exit: AnimatorStateExit,
  clip: GLTFAnimation,
  model: GLTFModel,
  animator: AnimatorStateComponent,
): SkeletonClipCue | undefined {
  const entered = animator.stateAt(exit.state);
  const next = entered && animationNamed(model, entered.clip);
  if (!entered || !next) return undefined;
  return {
    clipIndex: model.animations!.indexOf(next),
    loop: entered.loop,
    at: exit.exitTime * clip.duration,
    fade: exit.fixedDuration ? exit.duration : exit.duration * clip.duration,
    offset: exit.offset * next.duration,
  };
}
