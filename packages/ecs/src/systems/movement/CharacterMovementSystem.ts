import { CharacterMovementComponent } from '../../components/movement/CharacterMovementComponent';
import { MoveIntentComponent } from '../../components/movement/MoveIntentComponent';
import { Transform3DComponent } from '../../components/physics/Transform3DComponent';
import { AnimCurvesComponent } from '../../components/rendering/AnimCurvesComponent';
import { RootMotionComponent } from '../../components/rendering/RootMotionComponent';
import { SystemPriorities } from '../../constants/systemPriorities';
import { System } from '../../core/ecs/System';
import { wrapAngle } from './angles';
import { animatorHash } from '@animation/clip/parameters';
import { quat, vec3 } from 'gl-matrix';

const ROOT_MOTION_WEIGHT = animatorHash('RootMotionWeight');
const ROOT_MOTION_ROTATION_WEIGHT = animatorHash('RootMotionRotationWeight');

/**
 * Moves characters over the ground from their intent (MoveIntentComponent) and the root motion
 * their clips just played (RootMotionComponent), mixed the way the clips ask: the clips'
 * `RootMotionWeight` curve blends the travel from the code's (0) to the clips' (1), and the
 * facing is the clips' wherever they turn under a `RootMotionWeight` or
 * `RootMotionRotationWeight` above 0, the code's otherwise. A locomotion cycle is in place and
 * leaves it all to the code; a stop or a turn on the spot carries the character itself.
 *
 * The code's part: the facing turns toward the asked direction at the turn rate, the speed
 * approaches the asked share of the gait's speed, and the character travels along its facing —
 * its cycles are animated walking forward, so it never slides sideways. In the air it keeps
 * the speed and facing it took off with and falls under gravity, whatever the clips play.
 *
 * A render system, right after the animation: the motion the clips played this frame moves
 * the character on the frame it is drawn in, and a camera following it sees it move every
 * presented frame rather than at the logic tick's steps.
 */
export class CharacterMovementSystem extends System {
  private readonly rotation = quat.create();
  private readonly offset = vec3.create();
  private readonly rooted = vec3.create();

  constructor() {
    super('CharacterMovementSystem', SystemPriorities.CHARACTER_MOVEMENT, 'render');
  }

  update(deltaTime: number): void {
    for (const entity of this.world.getEntitiesWithComponents([
      CharacterMovementComponent,
      MoveIntentComponent,
      Transform3DComponent,
    ])) {
      const movement = entity.getComponent<CharacterMovementComponent>(
        CharacterMovementComponent.componentName,
      );
      const intent = entity.getComponent<MoveIntentComponent>(MoveIntentComponent.componentName);
      const transform = entity.getComponent<Transform3DComponent>(
        Transform3DComponent.componentName,
      );
      const scale = transform.scale[0];
      if (!movement.ground) {
        const ground = vec3.transformMat4(
          vec3.create(),
          movement.pivot,
          transform.getWorldMatrix(),
        );
        movement.ground = [ground[0], ground[1], ground[2]];
        movement.yaw = transform.rotation[1];
      }
      const flying = movement.airborne;
      this.jump(movement, intent.jump, deltaTime);
      intent.jump = false;

      const curves = entity.tryGetComponent(AnimCurvesComponent)?.values;
      const weight = flying ? 0 : Math.min(Math.max(curves?.get(ROOT_MOTION_WEIGHT) ?? 0, 0), 1);
      const rotationWeight = curves?.get(ROOT_MOTION_ROTATION_WEIGHT) ?? 0;
      const motion = flying ? undefined : entity.tryGetComponent(RootMotionComponent);

      // The clips' travel: where their motion carries the pivot, in the world
      const yaw = movement.yaw;
      vec3.set(this.rooted, 0, 0, 0);
      let rootTurn = 0;
      if (motion) {
        rootTurn = yawOf(motion.rotation) * movement.rootTurnScale;
        vec3.transformQuat(this.rooted, movement.pivot, motion.rotation);
        vec3.subtract(this.rooted, this.rooted, movement.pivot);
        vec3.add(this.rooted, this.rooted, motion.translation);
        quat.fromEuler(this.rotation, 0, (yaw * 180) / Math.PI, 0);
        vec3.transformQuat(this.rooted, this.rooted, this.rotation);
        vec3.scale(this.rooted, this.rooted, scale);
      }

      const [dx, dz] = intent.direction;
      const share = Math.min(Math.hypot(dx, dz), 1);
      const turning = !flying && (rotationWeight > 0 || (weight > 0 && rootTurn !== 0));
      if (turning) {
        movement.yaw = wrapAngle(yaw + rootTurn);
      } else if (!flying && share > 0) {
        const turn = wrapAngle(Math.atan2(dx, dz) - yaw);
        const step = movement.turnRate * deltaTime;
        movement.yaw = wrapAngle(yaw + Math.max(-step, Math.min(step, turn)));
      }
      const wanted = share * movement.gaitSpeeds[intent.gait] * intent.speedScale;
      const rate = wanted > movement.driveSpeed ? movement.acceleration : movement.deceleration;
      const speed = flying
        ? movement.speed
        : approach(movement.driveSpeed, wanted, rate * deltaTime);
      movement.driveSpeed = speed;

      const travel = speed * scale * deltaTime;
      const ground = movement.ground;
      ground[0] += (1 - weight) * Math.sin(movement.yaw) * travel + weight * this.rooted[0];
      ground[2] += (1 - weight) * Math.cos(movement.yaw) * travel + weight * this.rooted[2];
      // The clips' pace along the facing (+Z of the character's own frame)
      const rootSpeed = motion && deltaTime > 0 ? motion.translation[2] / deltaTime : 0;
      movement.speed = (1 - weight) * speed + weight * rootSpeed;

      // The transform that keeps the pivot on the ground point at this facing
      quat.fromEuler(this.rotation, 0, (movement.yaw * 180) / Math.PI, 0);
      vec3.scale(this.offset, movement.pivot, scale);
      vec3.transformQuat(this.offset, this.offset, this.rotation);
      transform.setRotation([0, movement.yaw, 0]);
      transform.setPosition([
        ground[0] - this.offset[0],
        ground[1] + movement.height * scale - this.offset[1],
        ground[2] - this.offset[2],
      ]);
    }
  }

  /**
   * Plays the jump for `deltaTime`: an asked jump starts on the ground, leaves it once its
   * delay is over, then rises and falls under gravity until it is back down.
   */
  private jump(movement: CharacterMovementComponent, asked: boolean, deltaTime: number): void {
    if (asked && !movement.jumping && movement.jumpHeight > 0) {
      movement.jumping = true;
      movement.takeoffIn = movement.jumpDelay;
    }
    if (!movement.jumping) return;
    let flight = deltaTime;
    if (!movement.airborne) {
      movement.takeoffIn -= deltaTime;
      if (movement.takeoffIn > 0) return;
      flight = -movement.takeoffIn;
      movement.airborne = true;
      movement.verticalSpeed = Math.sqrt(2 * movement.gravity * movement.jumpHeight);
    }
    const g = movement.gravity;
    movement.height += movement.verticalSpeed * flight - 0.5 * g * flight * flight;
    movement.verticalSpeed -= g * flight;
    if (movement.height <= 0 && movement.verticalSpeed < 0) {
      movement.height = 0;
      movement.verticalSpeed = 0;
      movement.airborne = false;
      movement.jumping = false;
    }
  }
}

// The turn of a rotation about the up axis, radians
function yawOf(q: quat): number {
  return Math.atan2(2 * (q[3] * q[1] + q[0] * q[2]), 1 - 2 * (q[1] * q[1] + q[0] * q[0]));
}

function approach(value: number, target: number, step: number): number {
  return value < target ? Math.min(value + step, target) : Math.max(value - step, target);
}
