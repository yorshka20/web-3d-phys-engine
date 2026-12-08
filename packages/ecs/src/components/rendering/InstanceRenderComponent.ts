import type { InstanceBatch } from '@renderer/frame/types';
import { Component } from '../../core/ecs/Component';

/**
 * The instance batches one entity draws: the seam between whatever lays out many copies of a
 * mesh (the factory, a forest) and WebGPURenderSystem, which gathers every shown entity's
 * batches into FrameData.instances. The producer owns the arrays and rewrites them when what
 * they show changes; the renderer uploads them every frame they are drawn.
 */
export class InstanceRenderComponent extends Component {
  static componentName = 'InstanceRender';

  batches: InstanceBatch[] = [];

  constructor() {
    super(InstanceRenderComponent.componentName);
  }

  recreate(): void {
    this.reset();
  }

  reset(): void {
    super.reset();
    this.batches = [];
  }
}
