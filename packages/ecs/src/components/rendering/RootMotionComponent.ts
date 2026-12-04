import { Component } from '../../core/ecs/Component';
import { quat, vec3 } from 'gl-matrix';

/**
 * How far the entity's clips moved it this frame (renderer `rootMotionOf`): a transform of the
 * entity's own frame where it stood before the frame — translation in its model units, before
 * the entity's scale — written by SkeletalAnimationSystem, identity on a frame the animation
 * did not advance. The clips only report the motion: whoever moves the entity
 * (CharacterMovementSystem) decides how much of it to take, by the clips' RootMotionWeight.
 */
export class RootMotionComponent extends Component {
  static componentName = 'RootMotion';

  readonly translation = vec3.create();
  readonly rotation = quat.create();

  constructor() {
    super(RootMotionComponent.componentName);
  }

  recreate(): void {
    this.reset();
  }

  reset(): void {
    super.reset();
    this.clear();
  }

  /** No motion. */
  clear(): void {
    vec3.set(this.translation, 0, 0, 0);
    quat.identity(this.rotation);
  }
}
