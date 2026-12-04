import { CharacterMovementComponent } from '../../components/movement/CharacterMovementComponent';
import { MoveIntentComponent } from '../../components/movement/MoveIntentComponent';
import { Transform3DComponent } from '../../components/physics/Transform3DComponent';
import { SystemPriorities } from '../../constants/systemPriorities';
import { System } from '../../core/ecs/System';
import { quat, vec3 } from 'gl-matrix';

/**
 * Moves characters over the ground from their intent (MoveIntentComponent): the facing turns
 * toward the asked direction at the turn rate, the speed approaches the asked share of the
 * gait's speed, and the character travels along its facing — its locomotion cycles are
 * animated walking forward, so it never slides sideways.
 *
 * A render system, in the loop the animation runs in: the pose and the motion it is animated
 * for are evaluated at the same instants, and a camera following the character sees it move
 * every presented frame rather than at the logic tick's steps.
 */
export class CharacterMovementSystem extends System {
  private readonly rotation = quat.create();
  private readonly offset = vec3.create();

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

      const [dx, dz] = intent.direction;
      const share = Math.min(Math.hypot(dx, dz), 1);
      if (share > 0) {
        const turn = wrapAngle(Math.atan2(dx, dz) - movement.yaw);
        const step = movement.turnRate * deltaTime;
        movement.yaw = wrapAngle(movement.yaw + Math.max(-step, Math.min(step, turn)));
      }
      const wanted = share * movement.gaitSpeeds[intent.gait];
      const rate = wanted > movement.speed ? movement.acceleration : movement.deceleration;
      movement.speed = approach(movement.speed, wanted, rate * deltaTime);

      const travel = movement.speed * scale * deltaTime;
      const ground = movement.ground;
      ground[0] += Math.sin(movement.yaw) * travel;
      ground[2] += Math.cos(movement.yaw) * travel;

      // The transform that keeps the pivot on the ground point at this facing
      quat.fromEuler(this.rotation, 0, (movement.yaw * 180) / Math.PI, 0);
      vec3.scale(this.offset, movement.pivot, scale);
      vec3.transformQuat(this.offset, this.offset, this.rotation);
      transform.setRotation([0, movement.yaw, 0]);
      transform.setPosition([
        ground[0] - this.offset[0],
        ground[1] - this.offset[1],
        ground[2] - this.offset[2],
      ]);
    }
  }
}

function approach(value: number, target: number, step: number): number {
  return value < target ? Math.min(value + step, target) : Math.max(value - step, target);
}

// The angle in (-π, π]: a turn the short way round
function wrapAngle(angle: number): number {
  return angle - 2 * Math.PI * Math.round(angle / (2 * Math.PI));
}
