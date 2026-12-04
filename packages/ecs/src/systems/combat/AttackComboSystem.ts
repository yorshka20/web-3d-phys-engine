import { AttackComboComponent } from '../../components/combat/AttackComboComponent';
import { CharacterMovementComponent } from '../../components/movement/CharacterMovementComponent';
import { AnimGraphComponent } from '../../components/rendering/AnimGraphComponent';
import { SystemPriorities } from '../../constants/systemPriorities';
import { System } from '../../core/ecs/System';

/**
 * Keeps each character's attack combo (AttackComboComponent) and tells its animation graph
 * which segment an attack plays, before the graph plays: entering a segment opens the chain
 * for the next one for the segment's window; the window running out or a jump breaks it.
 */
export class AttackComboSystem extends System {
  constructor() {
    super('AttackComboSystem', SystemPriorities.LOCOMOTION_ANIM, 'render');
  }

  update(deltaTime: number): void {
    for (const entity of this.world.getEntitiesWithComponents([
      AttackComboComponent,
      AnimGraphComponent,
    ])) {
      const graph = entity.tryGetComponent(AnimGraphComponent)?.graph;
      if (!graph) continue;
      const combo = entity.getComponent<AttackComboComponent>(AttackComboComponent.componentName);
      combo.remaining = Math.max(combo.remaining - deltaTime, 0);
      if (graph.state !== combo.graphState) {
        combo.graphState = graph.state;
        const entered = combo.segments.findIndex((segment) => segment.state === graph.state);
        if (entered >= 0) {
          combo.next = (entered + 1) % combo.segments.length;
          combo.remaining = combo.segments[entered].window;
        }
      }
      if (entity.tryGetComponent(CharacterMovementComponent)?.jumping) combo.breakChain();
      if (combo.remaining <= 0) combo.breakChain();
      graph.set(combo.param, combo.next);
    }
  }
}
