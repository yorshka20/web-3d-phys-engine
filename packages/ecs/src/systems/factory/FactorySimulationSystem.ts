import { FactoryComponent } from '../../components/factory/FactoryComponent';
import { SystemPriorities } from '../../constants/systemPriorities';
import { System } from '../../core/ecs/System';

/**
 * Banks every factory's time in whole ticks of its own fixed length: the simulation is integer
 * and deterministic per tick, so only full ticks are run. They run on the GPU, handed over by
 * FactoryRenderSystem with the frame.
 */
export class FactorySimulationSystem extends System {
  constructor() {
    super('FactorySimulationSystem', SystemPriorities.FACTORY, 'logic');
  }

  update(deltaTime: number): void {
    for (const entity of this.world.getEntitiesWithComponents([FactoryComponent])) {
      const component = entity.tryGetComponent(FactoryComponent);
      if (!component || component.paused) continue;
      const tickMs = component.factory.options.tickMs;
      component.pendingMs += deltaTime * 1000;
      const ticks = Math.floor(component.pendingMs / tickMs);
      component.owedTicks += ticks;
      component.pendingMs -= ticks * tickMs;
    }
  }
}
