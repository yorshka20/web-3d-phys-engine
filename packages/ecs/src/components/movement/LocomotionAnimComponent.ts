import { Component } from '../../core/ecs/Component';

export interface LocomotionAnimProps {
  speedParam: string;
}

/**
 * Which parameters of the entity's animation graph its movement drives (LocomotionAnimSystem):
 * the graph is written against its own parameter names, the movement knows none of them.
 */
export class LocomotionAnimComponent extends Component {
  static componentName = 'LocomotionAnim';

  // Float parameter set to the ground speed, in the CharacterMovementComponent's units/s
  speedParam = '';

  constructor(props: LocomotionAnimProps) {
    super(LocomotionAnimComponent.componentName);
    this.speedParam = props.speedParam;
  }

  recreate(props: LocomotionAnimProps): void {
    this.reset();
    this.speedParam = props.speedParam;
  }

  reset(): void {
    super.reset();
    this.speedParam = '';
  }
}
