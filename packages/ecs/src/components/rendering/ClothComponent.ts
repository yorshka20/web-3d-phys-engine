import { Component } from '@ecs/core/ecs/Component';
import type { ClothJob } from '@renderer/frame/types';
import { mat4 } from 'gl-matrix';

/**
 * Per-entity state of the bone cloth (ClothSystem). The rig lives on the model (`model.cloth`);
 * the simulation itself runs on the GPU (the renderer's cloth stage), which keeps its particle
 * state there. What lives here is the frame's job for it and the entity's last world matrix,
 * from which the inertia the particles carry is derived.
 */
export class ClothComponent extends Component {
  static componentName = 'Cloth';

  enabled = true;
  // Animator curve (hash) naming how much of the simulation shows: its magnitude is the target
  // share, and zero (or no curve) releases it to the full simulation
  weightCurve?: number;
  // The share shown now, eased toward the curve's target so a clip change never pops the cloth
  weight = 1;
  job?: ClothJob;
  readonly previousWorld = mat4.create();
  hasPrevious = false;

  constructor(props: { weightCurve?: number } = {}) {
    super(ClothComponent.componentName);
    this.weightCurve = props.weightCurve;
  }

  recreate(props: { weightCurve?: number } = {}): void {
    this.reset();
    this.weightCurve = props.weightCurve;
  }

  reset(): void {
    super.reset();
    this.enabled = true;
    this.weightCurve = undefined;
    this.job = undefined;
    this.weight = 1;
    this.hasPrevious = false;
  }
}
