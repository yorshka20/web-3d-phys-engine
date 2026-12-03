import { Mesh3DComponent } from '../../components/physics/mesh/Mesh3DComponent';
import { FacialComponent } from '../../components/rendering/FacialComponent';
import { SkeletonComponent } from '../../components/rendering/SkeletonComponent';
import { SystemPriorities } from '@ecs/constants/systemPriorities';
import { System } from '@ecs/core/ecs/System';
import {
  applyBlinkWeights,
  applyFacialBlendShapes,
  applyFacialPose,
  clampFacialWeights,
  facialClipWeights,
  type FacialBlink,
} from '@renderer/assets/facial/facial';
import { resolveGLTFModel } from './skeletonModel';

/**
 * The facial layer: between the clip sampling (SkeletalAnimationSystem) and the pose
 * composition (SkeletonPoseSystem), sets the face bones of every entity whose model has a face
 * rig (GLTFModel.facial). The weights are the resting emotion, overridden per region by the face
 * clip that accompanies the playing body clip (GLTFAnimation.facial), with the auto-blink laid
 * over it unless the face clip pauses it. The same weights drive the rig's blendshapes (the brow morph targets).
 */
export class FacialSystem extends System {
  constructor() {
    super('FacialSystem', SystemPriorities.FACIAL, 'render');
  }

  update(deltaTime: number): void {
    const entities = this.world.getEntitiesWithComponents([
      SkeletonComponent,
      FacialComponent,
      Mesh3DComponent,
    ]);
    for (const entity of entities) {
      const skeleton = entity.getComponent<SkeletonComponent>(SkeletonComponent.componentName);
      const face = entity.getComponent<FacialComponent>(FacialComponent.componentName);
      const model = resolveGLTFModel(entity);
      const rig = model?.facial;
      if (!skeleton?.initialized || !face?.enabled || !rig) {
        continue;
      }
      if (!face.weights || face.weights.length !== rig.ctrlNames.length) {
        face.weights = new Float32Array(rig.ctrlNames.length);
        face.blinkTime = -1;
        face.nextBlink = rig.blink ? this.blinkInterval(rig.blink) : 0;
      }

      const clip = model?.animations?.[skeleton.clipIndex]?.facial;
      facialClipWeights(rig, clip, skeleton.time, face.weights);

      if (rig.blink && !rig.disableBlink && !clip?.pauseAutoBlink) {
        this.advanceBlink(face, rig.blink, deltaTime);
        if (face.blinkTime >= 0) applyBlinkWeights(rig.blink, face.blinkTime, face.weights);
      } else {
        face.blinkTime = -1;
      }
      clampFacialWeights(rig, face.weights);

      applyFacialPose(
        rig,
        face.weights,
        skeleton.translations!,
        skeleton.rotations!,
        skeleton.scales!,
      );
      applyFacialBlendShapes(rig, face.weights, skeleton.morphWeights);
    }
  }

  private advanceBlink(face: FacialComponent, blink: FacialBlink, deltaTime: number): void {
    if (face.blinkTime >= 0) {
      face.blinkTime += deltaTime * blink.speed;
      if (face.blinkTime > blink.duration) {
        face.blinkTime = -1;
        face.nextBlink = this.blinkInterval(blink);
      }
      return;
    }
    face.nextBlink -= deltaTime;
    if (face.nextBlink <= 0) face.blinkTime = 0;
  }

  // Uniform in [interval, interval + range] (SkeletalMorphCore._GenerateNextRandomInterval)
  private blinkInterval(blink: FacialBlink): number {
    return blink.interval + Math.random() * blink.intervalRandomRange;
  }
}
