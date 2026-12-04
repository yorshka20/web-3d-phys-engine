import { AIComponent, PhysicsComponent, RenderComponent, StateComponent } from '@ecs/components';
import { SystemPriorities } from '@ecs/constants/systemPriorities';
import { System } from '@ecs/core/ecs/System';

export class StateEffectSystem extends System {
  constructor() {
    super('StateEffectSystem', SystemPriorities.STATE_EFFECT, 'render');
  }

  update(deltaTime: number): void {
    const entities = this.world.getEntitiesWithComponents([
      StateComponent,
      RenderComponent,
      PhysicsComponent,
      AIComponent,
    ]);

    for (const entity of entities) {
      const state = entity.getComponent<StateComponent>(StateComponent.componentName);

      // update per frame
      state.update();

      // Handle movement and AI effects
      if (state.getIsDazed()) {
        entity.tryGetComponent(PhysicsComponent)?.setVelocity([0, 0]);
        entity.tryGetComponent(AIComponent)?.pause();
      } else {
        entity.tryGetComponent(AIComponent)?.resume();
      }
    }
  }
}
