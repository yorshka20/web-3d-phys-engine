import type { RenderMaterialOverride } from '@renderer/frame/types';
import { Component } from '../../core/ecs/Component';

/**
 * Material properties an animation clip drives on every renderer of the entity this frame:
 * Unity's Animator material curves, written through the renderer's property block. The clip's
 * curves are the source; the system that plays the clip writes what it sampled at the current
 * time into `sampledProperties`, and WebGPURenderSystem puts it on the entity's draws, with the
 * entity's render VFX writes (EntityRenderVfxComponent) over it.
 */
export class AnimatedMaterialComponent extends Component {
  static componentName = 'AnimatedMaterial';

  sampledProperties: RenderMaterialOverride | undefined = undefined;

  constructor() {
    super(AnimatedMaterialComponent.componentName);
  }

  recreate(): void {
    this.reset();
  }

  reset(): void {
    super.reset();
    this.sampledProperties = undefined;
  }
}
