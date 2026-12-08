import { Transform3DComponent } from '../../components/physics/Transform3DComponent';
import { RootFrameComponent } from '../../components/rendering/RootFrameComponent';
import { SystemPriorities } from '../../constants/systemPriorities';
import { System } from '../../core/ecs/System';
import { quat, vec3 } from 'gl-matrix';

/**
 * Places each entity with a RootFrameComponent where its clips carry it: home · the frame the
 * animation just played. A render system right after the animation, like CharacterMovementSystem,
 * so the entity moves on the frame its pose is drawn in, and the cloth sees the travel as the
 * entity's motion.
 */
export class RootFrameSystem extends System {
  private readonly position = vec3.create();
  private readonly rotation = quat.create();

  constructor() {
    super('RootFrameSystem', SystemPriorities.CHARACTER_MOVEMENT, 'render');
  }

  update(): void {
    for (const entity of this.world.getEntitiesWithComponents([
      RootFrameComponent,
      Transform3DComponent,
    ])) {
      const frame = entity.getComponent<RootFrameComponent>(RootFrameComponent.componentName);
      const transform = entity.getComponent<Transform3DComponent>(
        Transform3DComponent.componentName,
      );
      const { home } = frame;
      vec3.multiply(this.position, frame.translation, home.scale);
      vec3.transformQuat(this.position, this.position, home.rotation);
      vec3.add(this.position, this.position, home.position);
      quat.multiply(this.rotation, home.rotation, frame.rotation);
      transform.setPosition([this.position[0], this.position[1], this.position[2]]);
      transform.setRotationQuat(this.rotation);
      transform.setScale([home.scale[0], home.scale[1], home.scale[2]]);
    }
  }
}
