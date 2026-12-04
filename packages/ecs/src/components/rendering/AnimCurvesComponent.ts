import { Component } from '../../core/ecs/Component';

/**
 * The curves the entity's animation outputs this frame beside its pose: the Animator float
 * parameters its clips drive (`WeaponHide`, `LookatWeight`…), by Animator.StringToHash of the
 * name (CRC32: `WeaponHide` = 2765131272), blended as the clips are. SkeletalAnimationSystem
 * rewrites them every frame the entity is animated; a curve no playing clip drives is absent.
 * Readers (prop visibility, later IK weights and cloth) take them from here, never from the
 * clips.
 */
export class AnimCurvesComponent extends Component {
  static componentName = 'AnimCurves';

  readonly values = new Map<number, number>();

  constructor() {
    super(AnimCurvesComponent.componentName);
  }

  recreate(): void {
    this.reset();
  }

  reset(): void {
    super.reset();
    this.values.clear();
  }
}
