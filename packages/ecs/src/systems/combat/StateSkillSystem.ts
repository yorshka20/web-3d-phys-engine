import { SkillCastComponent } from '../../components/combat/SkillCastComponent';
import { StateSkillsComponent } from '../../components/combat/StateSkillsComponent';
import { AnimGraphComponent } from '../../components/rendering/AnimGraphComponent';
import { SystemPriorities } from '../../constants/systemPriorities';
import { System } from '../../core/ecs/System';

/**
 * Reports the skill a character's animation graph casts (StateSkillsComponent) on its
 * SkillCastComponent, after the graph has played the frame: entering a state that casts a
 * skill begins a cast on the state's clock, a part of the same cast handing over to the next
 * goes on with it, leaving them ends the cast.
 */
export class StateSkillSystem extends System {
  constructor() {
    super('StateSkillSystem', SystemPriorities.SKILL_CAST, 'render');
  }

  update(): void {
    for (const entity of this.world.getEntitiesWithComponents([
      StateSkillsComponent,
      SkillCastComponent,
      AnimGraphComponent,
    ])) {
      const machine = entity.tryGetComponent(AnimGraphComponent)?.graph?.machine;
      const states = entity.getComponent<StateSkillsComponent>(StateSkillsComponent.componentName);
      const cast = entity.getComponent<SkillCastComponent>(SkillCastComponent.componentName);
      const state = machine?.current;
      const entry = state !== undefined ? states.byState[state] : undefined;
      const elapsed = entry ? entry.offset + machine!.elapsed : 0;
      if (state !== states.graphState) {
        const before =
          states.graphState !== undefined ? states.byState[states.graphState] : undefined;
        states.graphState = state;
        if (entry && before?.cast === entry.cast && cast.skill === entry.skill)
          cast.elapsed = elapsed;
        else if (entry) cast.begin(entry.skill, elapsed);
        else if (cast.skill !== undefined) cast.end();
      } else if (entry && cast.skill !== undefined) {
        cast.elapsed = elapsed;
      }
    }
  }
}
