import { CharacterMovementComponent } from '../../components/movement/CharacterMovementComponent';
import { LocomotionAnimComponent } from '../../components/movement/LocomotionAnimComponent';
import { MoveIntentComponent, type Gait } from '../../components/movement/MoveIntentComponent';
import { AnimGraphComponent } from '../../components/rendering/AnimGraphComponent';
import { SystemPriorities } from '../../constants/systemPriorities';
import { System } from '../../core/ecs/System';
import { wrapAngle } from './angles';

// The clips' own numbering of the gaits (their GaitMark curve)
const GAIT_MARK: Record<Gait, number> = { walk: 1, run: 2, sprint: 3 };

/**
 * Feeds each character's movement and intent to the parameters of its animation graph, before
 * the graph plays: the movement as the last frame left it, which the clips then follow (the
 * movement of this frame takes the root motion they play).
 */
export class LocomotionAnimSystem extends System {
  constructor() {
    super('LocomotionAnimSystem', SystemPriorities.LOCOMOTION_ANIM, 'render');
  }

  update(): void {
    for (const entity of this.world.getEntitiesWithComponents([
      CharacterMovementComponent,
      MoveIntentComponent,
      LocomotionAnimComponent,
      AnimGraphComponent,
    ])) {
      const graph = entity.tryGetComponent(AnimGraphComponent)?.graph;
      if (!graph) continue;
      const { params } = entity.getComponent<LocomotionAnimComponent>(
        LocomotionAnimComponent.componentName,
      );
      const movement = entity.getComponent<CharacterMovementComponent>(
        CharacterMovementComponent.componentName,
      );
      const intent = entity.getComponent<MoveIntentComponent>(MoveIntentComponent.componentName);
      const [dx, dz] = intent.direction;
      const moving = dx !== 0 || dz !== 0;
      if (params.speed) graph.set(params.speed, movement.speed);
      if (params.moving) graph.set(params.moving, moving);
      if (params.turn) {
        graph.set(params.turn, moving ? wrapAngle(Math.atan2(dx, dz) - movement.yaw) : 0);
      }
      if (params.gait) graph.set(params.gait, GAIT_MARK[intent.gait]);
      if (params.jumping) graph.set(params.jumping, movement.jumping);
    }
  }
}
