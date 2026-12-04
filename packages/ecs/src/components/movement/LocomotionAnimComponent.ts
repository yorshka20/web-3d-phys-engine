import { Component } from '../../core/ecs/Component';

/** The graph parameters a character's movement drives; a name left out is not driven. */
export interface LocomotionAnimParams {
  // Float: the ground speed, in the CharacterMovementComponent's units/s
  speed?: string;
  // Bool: whether the intent asks to move at all
  moving?: string;
  // Float: the asked direction's angle from the facing, radians in (-π, π], positive to the
  // left (counter-clockwise seen from above); 0 while not moving
  turn?: string;
  // Float: the asked gait as the clips number it (their GaitMark curve): walk 1, run 2, sprint 3
  gait?: string;
  // Bool: from the asked jump until the character lands
  jumping?: string;
}

export interface LocomotionAnimProps {
  params: LocomotionAnimParams;
}

/**
 * Which parameters of the entity's animation graph its movement drives (LocomotionAnimSystem):
 * the graph is written against its own parameter names, the movement knows none of them.
 */
export class LocomotionAnimComponent extends Component {
  static componentName = 'LocomotionAnim';

  params: LocomotionAnimParams = {};

  constructor(props: LocomotionAnimProps) {
    super(LocomotionAnimComponent.componentName);
    this.params = { ...props.params };
  }

  recreate(props: LocomotionAnimProps): void {
    this.reset();
    this.params = { ...props.params };
  }

  reset(): void {
    super.reset();
    this.params = {};
  }
}
