import { Component } from '../../core/ecs/Component';

// A state of the character's animation graph that plays (part of) a skill's cast
export interface StateSkill {
  skill: string;
  // The state the cast begins in: a state of the same cast goes on with it, any other begins a
  // new one
  cast: string;
  // Seconds of the skill's timeline at which the state begins
  offset: number;
}

export interface StateSkillsProps {
  // Root state of the character's animation graph -> the skill it casts
  byState: Readonly<Record<string, StateSkill>>;
}

/**
 * Casts a skill while the character's animation graph plays one of its states (StateSkillSystem
 * reports it on the SkillCastComponent): for an action layer that is the graph itself, each
 * action a state (or a run of states, one per part) whose clock is the skill's.
 */
export class StateSkillsComponent extends Component {
  static componentName = 'StateSkills';

  byState: Readonly<Record<string, StateSkill>> = {};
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
