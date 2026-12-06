import type { MovementTuning } from '@ecs/components/movement/CharacterMovementComponent';
import type { HGRPBattle } from '../formats/battle';
import { type HGRPMovementSetting, type HGRPMovementSettings } from '../formats/gameplaySettings';
import { unityCurve } from '../formats/curve';

// How a character moves in control mode, resolved from the client's data the way the client
// resolves it (decompiled MovementComponent / MovePipeline* / RotatorComponent; workbook
// 2026-12-05-movement-real-data). The setting's metres are the model's units: the HGRP models
// are at metre scale.

// MovementEnv.LoadSettings switches every character to this setting
const DEFAULT_SETTING = 'Default';
const DEGREES = Math.PI / 180;

export interface HGRPMovementRole {
  // A squad follower, not the character the player moves: the squad's accelerations, and no
  // rotation easing by how long the ask has lasted (that measure is the main character's)
  follower: boolean;
}

/**
 * The movement of a character with `battle`'s per-character data (its gait speed multipliers)
 * under the Default MovementSetting. Without battle data the multipliers are 1.
 */
export function hgrpMovementTuning(
  settings: HGRPMovementSettings,
  battle: HGRPBattle | undefined,
  { follower }: HGRPMovementRole,
): MovementTuning {
  const setting = settings.settings[DEFAULT_SETTING];
  if (!setting) throw new Error(`[hgrp] movement.json has no ${DEFAULT_SETTING} setting`);
  const data = battle?.movement?.data ?? {};
  const multiplier = (name: string) => {
    const value = data[name];
    return typeof value === 'number' ? value : 1;
  };
  type Field = keyof HGRPMovementSetting;
  const per = (walk: Field, run: Field, sprint: Field) => {
    const value = (name: Field) => {
      const found = setting[name];
      if (typeof found !== 'number') throw new Error(`[hgrp] MovementSetting has no ${name}`);
      return found;
    };
    return { walk: value(walk), run: value(run), sprint: value(sprint) };
  };
  const speeds = per('_walkSpeed', '_runSpeed', '_sprintSpeed');

  return {
    // MovementComponent.get_walkSpeed etc.: the setting's speed × movementData's multiplier
    gaitSpeeds: {
      walk: speeds.walk * multiplier('_walkSpeedMultiplier'),
      run: speeds.run * multiplier('_runSpeedMultiplier'),
      sprint: speeds.sprint * multiplier('_sprintSpeedMultiplier'),
    },
    // MovementComponent._GetAcceleration: the main character's, or a squad member's
    acceleration: follower
      ? per('_squadWalkAcceleration', '_squadRunAcceleration', '_squadSprintAcceleration')
      : per('_walkAcceleration', '_runAcceleration', '_sprintAcceleration'),
    // MovementComponent.get_friction (`_friction` itself is read nowhere)
    friction: per('_walkFriction', '_runFriction', '_sprintFriction'),
    // MovePipelineGrounded._CalcVelocityBrakingGrounded(_maxDeceleration), _noInputFriction
    brakingDeceleration: setting._maxDeceleration,
    brakingFriction: setting._noInputFriction,
    // RotatorComponent's smooth time; the rotation speeds only scale it by their ratio to the
    // final rate, which is 1 without ability or environment multipliers
    rotationSmoothTime: per(
      '_rotationSmoothTimeWalk',
      '_rotationSmoothTimeRun',
      '_rotationSmoothTimeSprint',
    ),
    rotationSmoothByMoveTime: follower
      ? undefined
      : unityCurve(
          setting._rotationSmoothMultiplierByMoveTime,
          '_rotationSmoothMultiplierByMoveTime',
        ),
    jumpHeight: setting._maxJumpHeight,
    gravity: setting._gravity,
    fallingGravity: setting._fallingGravity,
    apexTime: setting._apexTime,
    apexGravity: setting._apexGravity,
    maxFallingSpeed: setting._maxFallingSpeed,
    jumpDelay: setting._jumpDelay,
    jumpBufferTime: setting._jumpBufferTime,
    takeoffSpeed: per(
      '_startHorizontalSpeedWalk',
      '_startHorizontalSpeedRun',
      '_startHorizontalSpeedSprint',
    ),
    maxTakeoffSpeed: setting._inAirMaxInitHorizontalSpeed,
    airMaxSpeed: per(
      '_inAirMaxHorizontalSpeedWalk',
      '_inAirMaxHorizontalSpeedRun',
      '_inAirMaxHorizontalSpeedSprint',
    ),
    airAcceleration: setting._inAirAcceleration,
    airDeceleration: per(
      '_inAirDecelerationNoInputWalk',
      '_inAirDecelerationNoInputRun',
      '_inAirDecelerationNoInputSprint',
    ),
    airSteeringDeceleration: per(
      '_inAirDecelerationWithInputWalk',
      '_inAirDecelerationWithInputRun',
      '_inAirDecelerationWithInputSprint',
    ),
    airTurn: {
      initial: setting._inAirInitialAngularSpeed * DEGREES,
      acceleration: setting._inAirAngularAcceleration * DEGREES,
      deceleration: setting._inAirAngularDeceleration * DEGREES,
      max: setting._inAirMaxAngularSpeed * DEGREES,
    },
  };
}
