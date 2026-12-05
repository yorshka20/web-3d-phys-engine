import { SkillCastComponent } from '../../components/combat/SkillCastComponent';
import { StateSkillsComponent } from '../../components/combat/StateSkillsComponent';
import { AnimGraphComponent } from '../../components/rendering/AnimGraphComponent';
import { SystemPriorities } from '../../constants/systemPriorities';
import { System } from '../../core/ecs/System';

/**
 * Reports the skill a character's animation graph casts (StateSkillsComponent) on its
 * SkillCastComponent, after the graph has played the frame: entering a state that casts a
 * skill begins a cast on the state's clock, leaving it ends the cast.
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
      const skill = state !== undefined ? states.byState[state] : undefined;
      if (state !== states.graphState) {
        states.graphState = state;
        if (skill !== undefined) cast.begin(skill, machine!.elapsed);
        else if (cast.skill !== undefined) cast.end();
      } else if (skill !== undefined && cast.skill !== undefined) {
        cast.elapsed = machine!.elapsed;
      }
    }
  }
}
