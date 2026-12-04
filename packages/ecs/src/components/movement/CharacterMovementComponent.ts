import { Component } from '../../core/ecs/Component';
import type { Vec3 } from '../../types/types';
import type { Gait } from './MoveIntentComponent';

export interface CharacterMovementProps {
  gaitSpeeds: Readonly<Record<Gait, number>>;
  pivot?: Vec3;
  acceleration?: number;
  deceleration?: number;
  turnRate?: number;
}

/**
 * A character moved over the ground by code (CharacterMovementSystem): it travels along the way
 * it faces, its speed approaching what its MoveIntentComponent asks for and its facing turning
 * toward the asked direction. Speeds and lengths are in the entity's own units (its model
 * space), so they hold at any scale the entity is drawn at.
 */
export class CharacterMovementComponent extends Component {
  static componentName = 'CharacterMovement';

  // Ground speed of each gait at full intent, units/s: what its locomotion cycle is animated for
  gaitSpeeds: Record<Gait, number> = { walk: 0, run: 0, sprint: 0 };
  // The model-space point the character stands on: it turns about it and carries it over the
  // ground (a model's origin need not be under its feet)
  readonly pivot: Vec3 = [0, 0, 0];
  // units/s² while speeding up / slowing down
  acceleration = 8;
  deceleration = 12;
  // rad/s
  turnRate = 2 * Math.PI;

  // Ground speed along the facing, units/s
  speed = 0;
  // Facing about world up, radians: yaw 0 faces +Z
  yaw = 0;
  // World point of the pivot; taken from the transform on the first update
  ground: Vec3 | undefined = undefined;

  constructor(props: CharacterMovementProps) {
    super(CharacterMovementComponent.componentName);
    this.apply(props);
  }

  recreate(props: CharacterMovementProps): void {
    this.reset();
    this.apply(props);
  }

  reset(): void {
    super.reset();
    this.gaitSpeeds = { walk: 0, run: 0, sprint: 0 };
    this.pivot[0] = this.pivot[1] = this.pivot[2] = 0;
    this.acceleration = 8;
    this.deceleration = 12;
    this.turnRate = 2 * Math.PI;
    this.speed = 0;
    this.yaw = 0;
    this.ground = undefined;
  }

  private apply(props: CharacterMovementProps): void {
    this.gaitSpeeds = { ...props.gaitSpeeds };
    if (props.pivot) {
      this.pivot[0] = props.pivot[0];
      this.pivot[1] = props.pivot[1];
      this.pivot[2] = props.pivot[2];
    }
    this.acceleration = props.acceleration ?? this.acceleration;
    this.deceleration = props.deceleration ?? this.deceleration;
    this.turnRate = props.turnRate ?? this.turnRate;
  }
}
