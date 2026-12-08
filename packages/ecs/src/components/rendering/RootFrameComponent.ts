import { Component } from '../../core/ecs/Component';
import { quat, vec3 } from 'gl-matrix';

/**
 * An entity placed at `home` and carried from there by its clips (AnimationClip.frame,
 * `rootFrameOf`): a character that plays a choreography on its spot rather than moving under its
 * own control. SkeletalAnimationSystem writes where the clips carry its frame (`translation`,
 * `rotation`: model space, before the entity's scale; identity for clips that carry nothing),
 * RootFrameSystem places the entity at home · that frame. Whoever places the entity sets `home`,
 * never the Transform3D, which RootFrameSystem rewrites every frame.
 */
export class RootFrameComponent extends Component {
  static componentName = 'RootFrame';

  readonly home = {
    position: vec3.create(),
    rotation: quat.create(),
    scale: vec3.fromValues(1, 1, 1),
  };
  readonly translation = vec3.create();
  readonly rotation = quat.create();

  constructor() {
    super(RootFrameComponent.componentName);
  }

  recreate(): void {
    this.reset();
  }

  reset(): void {
    super.reset();
    vec3.set(this.home.position, 0, 0, 0);
    quat.identity(this.home.rotation);
    vec3.set(this.home.scale, 1, 1, 1);
    vec3.set(this.translation, 0, 0, 0);
    quat.identity(this.rotation);
  }
}
