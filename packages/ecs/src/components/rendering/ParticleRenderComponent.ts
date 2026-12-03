import type { ParticleBatch } from '@renderer/frame/types';
import { Component } from '../../core/ecs/Component';

/**
 * This frame's particle batches of one entity: the seam between whatever produces particles
 * (the effect simulation, a test emitter) and WebGPURenderSystem, which gathers every entity's
 * batches into FrameData.particles. The producer rewrites `batches` each frame.
 */
export class ParticleRenderComponent extends Component {
  static componentName = 'ParticleRender';

  batches: ParticleBatch[] = [];
  visible = true;

  constructor() {
    super(ParticleRenderComponent.componentName);
  }

  recreate(): void {
    this.reset();
  }

  reset(): void {
    super.reset();
    this.batches = [];
    this.visible = true;
  }
}
