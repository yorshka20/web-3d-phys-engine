import type { ModelBounds } from '@renderer/assets/modelBounds';
import { Component } from '../../core/ecs/Component';

export interface ModelBoundsComponentProps {
  bounds: ModelBounds;
}

/**
 * The entity's model's bind-pose box, model space, written once when the model is loaded.
 * What a camera frames and a pick tests against: the pose moves limbs, but the bind-pose box
 * of a standing figure stays a fair envelope for both (worldBounds.ts carries it into the
 * world).
 */
export class ModelBoundsComponent extends Component {
  static componentName = 'ModelBounds';

  min: [number, number, number] = [0, 0, 0];
  max: [number, number, number] = [0, 0, 0];

  constructor(props: ModelBoundsComponentProps) {
    super(ModelBoundsComponent.componentName);
    this.set(props.bounds);
  }

  recreate(props: ModelBoundsComponentProps): void {
    this.reset();
    this.set(props.bounds);
  }

  reset(): void {
    super.reset();
    this.min = [0, 0, 0];
    this.max = [0, 0, 0];
  }

  private set({ min, max }: ModelBounds): void {
    this.min = [min[0], min[1], min[2]];
    this.max = [max[0], max[1], max[2]];
  }
}
