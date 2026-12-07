import { Component } from '../../core/ecs/Component';

export interface WindComponentProps {
  direction?: [number, number, number];
  speed?: number;
}

/**
 * The scene's wind, on its environment entity (one per world): the world direction the air
 * moves toward (unit) and its speed in m/s. What it moves, and how gusty that is, is the
 * mover's own data (a cloth chain's wind influence).
 */
export class WindComponent extends Component {
  static componentName = 'Wind';

  direction: [number, number, number] = [0, 0, 1];
  speed = 0;

  constructor(props: WindComponentProps = {}) {
    super(WindComponent.componentName);
    this.apply(props);
  }

  recreate(props: WindComponentProps = {}): void {
    this.reset();
    this.apply(props);
  }

  reset(): void {
    super.reset();
    this.direction = [0, 0, 1];
    this.speed = 0;
  }

  private apply(props: WindComponentProps): void {
    if (props.direction) this.direction = [...props.direction];
    if (props.speed !== undefined) this.speed = props.speed;
  }
}
