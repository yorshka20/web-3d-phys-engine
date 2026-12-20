import { Component } from '../../core/ecs/Component';
import type { WardrobeStance } from '../../wardrobe/outfit';

export interface StanceComponentProps {
  stance: WardrobeStance;
}

/**
 * How the entity's skeleton stands in what it wears on its feet (StanceSystem): its clips were
 * made for the heels of its own shoes, and bare feet or another heel take the feet turned and
 * the body lowered or raised by the difference.
 */
export class StanceComponent extends Component {
  static componentName = 'Stance';

  stance: WardrobeStance;

  constructor(props: StanceComponentProps) {
    super(StanceComponent.componentName);
    this.stance = props.stance;
  }

  recreate(props: StanceComponentProps): void {
    this.reset();
    this.stance = props.stance;
  }

  reset(): void {
    super.reset();
    this.stance = { root: '', drop: 0, turns: {} };
  }
}
