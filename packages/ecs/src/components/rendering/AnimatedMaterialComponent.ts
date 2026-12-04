import type { RenderMaterialOverride } from '@renderer/frame/types';
import { Component } from '../../core/ecs/Component';

/**
 * Material properties an animation clip drives on every renderer of the entity this frame:
 * Unity's Animator material curves, written through the renderer's property block. The system
 * that plays the clip sets `override`; WebGPURenderSystem puts it on the entity's draws, with
 * the entity's render VFX writes (EntityRenderVfxComponent) over it.
 */
export class AnimatedMaterialComponent extends Component {
  static componentName = 'AnimatedMaterial';

  override: RenderMaterialOverride | undefined = undefined;

  constructor() {
    super(AnimatedMaterialComponent.componentName);
  }

  recreate(): void {
    this.reset();
  }

  reset(): void {
    super.reset();
    this.override = undefined;
  }
}
