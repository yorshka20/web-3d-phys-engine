import { AttackComboComponent } from '../../components/combat/AttackComboComponent';
import { CharacterMovementComponent } from '../../components/movement/CharacterMovementComponent';
import { AnimGraphComponent } from '../../components/rendering/AnimGraphComponent';
import { SystemPriorities } from '../../constants/systemPriorities';
import { System } from '../../core/ecs/System';

/**
 * Keeps each character's attack combo (AttackComboComponent) and tells its animation graph,
 * before the graph plays, which segment an attack plays and whether it may cut the segment
 * under way short: entering a segment's first state begins it; a jump breaks the chain.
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
      combo.elapsed += deltaTime;
      if (graph.state !== combo.graphState) {
        combo.graphState = graph.state;
        const begun = combo.segments.findIndex((segment) => segment.states[0] === graph.state);
        if (begun >= 0) {
          combo.segment = begun;
          combo.elapsed = 0;
        }
      }
      if (entity.tryGetComponent(CharacterMovementComponent)?.jumping) combo.breakChain();
      graph.set(combo.param, combo.next);
      graph.set(combo.openParam, combo.open);
    }
  }
}
