import { Component } from '../../core/ecs/Component';
import type { Vec3 } from '../../types/types';
import type { Gait } from './MoveIntentComponent';

export interface CharacterMovementProps {
  gaitSpeeds: Readonly<Record<Gait, number>>;
  pivot?: Vec3;
  acceleration?: number;
  deceleration?: number;
  turnRate?: number;
  jumpHeight?: number;
  jumpDelay?: number;
  gravity?: number;
}

/**
 * A character moved over the ground by code (CharacterMovementSystem): it travels along the way
 * it faces, its speed approaching what its MoveIntentComponent asks for and its facing turning
 * toward the asked direction. Speeds and lengths are in the entity's own units (its model
 * space), so they hold at any scale the entity is drawn at.
 *
 * A jump waits `jumpDelay` for the start to crouch and push off, then leaves the ground at the
 * speed that climbs `jumpHeight` under `gravity`, and flies with the ground speed and facing
 * it took off with until it is back on the ground. A jump height of 0 never jumps.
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
  // units, s, units/s²
  jumpHeight = 0;
  jumpDelay = 0;
  gravity = 9.81;

  // The clips' turn is played this many times over (root motion warp): a turn on the spot
  // animated for 90° or 180° lands on the angle actually asked for
  rootTurnScale = 1;

  // Ground speed along the facing, units/s
  speed = 0;
  // The code's own speed, approaching the intent's whatever share of the travel the clips
  // take: when a clip that carries the character itself (a dash, a stop) hands back, the
  // character goes on at the pace asked, not at the clip's
  driveSpeed = 0;
  // Facing about world up, radians: yaw 0 faces +Z
  yaw = 0;
  // World point of the pivot; taken from the transform on the first update
  ground: Vec3 | undefined = undefined;
  // From the asked jump until it lands; off the ground from its takeoff
  jumping = false;
  airborne = false;
  // Seconds left before a jump leaves the ground
  takeoffIn = 0;
  // Height of the pivot above the ground point, and its speed up, units and units/s
  height = 0;
  verticalSpeed = 0;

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
    this.jumpHeight = 0;
    this.jumpDelay = 0;
    this.gravity = 9.81;
    this.rootTurnScale = 1;
    this.speed = 0;
    this.driveSpeed = 0;
    this.yaw = 0;
    this.ground = undefined;
    this.jumping = false;
    this.airborne = false;
    this.takeoffIn = 0;
    this.height = 0;
    this.verticalSpeed = 0;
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
    this.jumpHeight = props.jumpHeight ?? this.jumpHeight;
    this.jumpDelay = props.jumpDelay ?? this.jumpDelay;
    this.gravity = props.gravity ?? this.gravity;
  }
}
