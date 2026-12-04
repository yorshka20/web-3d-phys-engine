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
  // The turn on the spot toward the way to face (MoveIntentComponent.face)
  turnInPlace?: TurnInPlaceParams;
}

/**
 * A turn on the spot plays in one of two alternating states, so a turn can follow a turn
 * that is still fading out: the one entered next reads its own angle while the other's stays
 * where it was.
 */
export interface TurnInPlaceParams {
  // Float: the way to face's angle from the facing now, radians in (-π, π], positive to the
  // left; 0 without a way to face
  face: string;
  // Float: the angle each of the two turn states turns by, radians, positive to the left; it
  // follows `face` while its turn may still take a new angle (the clips' isDuringNewTurnInsitu
  // curve), then holds
  angleA: string;
  angleB: string;
  // Bool: the turn last entered is A's; the next one enters B's
  onA: string;
  // Bool: the way to face moved on faster than the turn under way can reach it; another
  // turn should follow
  again: string;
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

  // The turn on the spot as LocomotionAnimSystem last left it: which state the turn under way
  // plays in, the clips' new-turn curve, the angle the turn set out to turn by (radians, its
  // size) and the way to face's heading (radians; undefined without one)
  turnOnA = false;
  turnWindow = 0;
  turnAngle = 0;
  faceYaw: number | undefined = undefined;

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
    this.turnOnA = false;
    this.turnWindow = 0;
    this.turnAngle = 0;
    this.faceYaw = undefined;
  }
}
