import type { ClipEvent } from '@animation/clip/events';
import { Component } from '../../core/ecs/Component';

/**
 * The AnimationEvents the entity's animation passed this frame (SkeletalAnimationSystem), in
 * the order they fired — Unity's AnimationEvent dispatch. Only the playing state's clip fires,
 * and only while the animation plays: a paused or scrubbed clip fires nothing. Consumers
 * (WeatherExposureSystem: SetWetIntensity) read `fired` in the same frame; it is rewritten
 * every frame the entity is animated.
 */
export class AnimEventsComponent extends Component {
  static componentName = 'AnimEvents';

  readonly fired: ClipEvent[] = [];

  constructor() {
    super(AnimEventsComponent.componentName);
  }

  recreate(): void {
    this.reset();
  }

  reset(): void {
    super.reset();
    this.fired.length = 0;
  }
}
