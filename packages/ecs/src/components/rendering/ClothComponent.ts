import { Component } from '@ecs/core/ecs/Component';
import type { ClothJob } from '@renderer/frame/types';
import { mat4 } from 'gl-matrix';

// The swing damping (ClothJob.swingDamping) a character's cloth starts with
export const CLOTH_SWING_DAMPING = 0.5;

/**
 * Per-entity state of the bone cloth (ClothSystem). The rig lives on the model (`model.cloth`);
 * the simulation itself runs on the GPU (the renderer's cloth stage), which keeps its particle
 * state there. What lives here is the frame's job for it and the entity's last world matrix,
 * from which the inertia the particles carry is derived.
 */
export class ClothComponent extends Component {
  static componentName = 'Cloth';

  enabled = true;
  // Animator curve (hash) naming how freely the simulation moves (ClothJob.weight): its
  // magnitude is the target, and zero (or no curve) releases it to the full simulation
  weightCurve?: number;
  // The weight now, eased toward the curve's target so a clip change never pops the cloth
  weight = 1;
  swingDamping = CLOTH_SWING_DAMPING;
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
    this.swingDamping = CLOTH_SWING_DAMPING;
    this.hasPrevious = false;
  }
}
