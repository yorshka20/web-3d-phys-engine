import { Component } from '../../core/ecs/Component';

export interface StateSkillsProps {
  // Root state of the character's animation graph -> the skill playing it casts
  byState: Readonly<Record<string, string>>;
}

/**
 * Casts a skill while the character's animation graph plays one of its states (StateSkillSystem
 * reports it on the SkillCastComponent): for an action layer that is the graph itself, each
 * action a state whose clock is the skill's.
 */
export class StateSkillsComponent extends Component {
  static componentName = 'StateSkills';

  byState: Readonly<Record<string, string>> = {};
  // The graph's state when last seen
  graphState: string | undefined = undefined;

  constructor(props: StateSkillsProps) {
    super(StateSkillsComponent.componentName);
    this.byState = props.byState;
  }

  recreate(props: StateSkillsProps): void {
    this.reset();
    this.byState = props.byState;
  }

  reset(): void {
    super.reset();
    this.byState = {};
    this.graphState = undefined;
  }
}
