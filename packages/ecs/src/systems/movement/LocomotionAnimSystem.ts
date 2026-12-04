import { CharacterMovementComponent } from '../../components/movement/CharacterMovementComponent';
import { LocomotionAnimComponent } from '../../components/movement/LocomotionAnimComponent';
import { AnimGraphComponent } from '../../components/rendering/AnimGraphComponent';
import { SystemPriorities } from '../../constants/systemPriorities';
import { System } from '../../core/ecs/System';

/** Feeds the frame's movement to the parameters of the entity's animation graph it names. */
export class LocomotionAnimSystem extends System {
  constructor() {
    super('LocomotionAnimSystem', SystemPriorities.LOCOMOTION_ANIM, 'render');
  }

  update(): void {
    for (const entity of this.world.getEntitiesWithComponents([
      CharacterMovementComponent,
      LocomotionAnimComponent,
      AnimGraphComponent,
    ])) {
      const graph = entity.tryGetComponent(AnimGraphComponent)?.graph;
      if (!graph) continue;
      const { speedParam } = entity.getComponent<LocomotionAnimComponent>(
        LocomotionAnimComponent.componentName,
      );
      const movement = entity.getComponent<CharacterMovementComponent>(
        CharacterMovementComponent.componentName,
      );
      graph.set(speedParam, movement.speed);
    }
  }
}
