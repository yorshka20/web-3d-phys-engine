import type { MovementTuning } from '../../../components/movement/CharacterMovementComponent';

const each = (walk: number, run: number, sprint: number) => ({ walk, run, sprint });

/** A tuning with round numbers for the movement tests; `overrides` replaces fields. */
export function testTuning(overrides: Partial<MovementTuning> = {}): MovementTuning {
  return {
    gaitSpeeds: each(1, 4, 6),
    acceleration: each(8, 8, 8),
    friction: each(1, 1, 1),
    brakingDeceleration: 8,
    brakingFriction: 0,
    rotationSmoothTime: each(0.2, 0.2, 0.2),
    jumpHeight: 0,
    gravity: 8,
    fallingGravity: 8,
    apexTime: 0,
    apexGravity: 0,
    maxFallingSpeed: 100,
    jumpDelay: 0,
    jumpBufferTime: 0,
    takeoffSpeed: each(1, 3, 5),
    maxTakeoffSpeed: 10,
    airMaxSpeed: each(1, 3, 5),
    airAcceleration: 0,
    airDeceleration: each(2, 2, 2),
    airSteeringDeceleration: each(1, 1, 1),
    airTurn: { initial: 0, acceleration: 0, deceleration: 0, max: 0 },
    ...overrides,
  };
}
