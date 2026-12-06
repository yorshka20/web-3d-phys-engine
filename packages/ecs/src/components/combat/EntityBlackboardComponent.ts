import { Component } from '../../core/ecs/Component';

export interface EntityBlackboardProps {
  values: Readonly<Record<string, number>>;
}

/**
 * A character's own blackboard: named numbers its skills branch on (a skill's condition reads
 * them on the character that cast the chain).
 */
export class EntityBlackboardComponent extends Component {
  static componentName = 'EntityBlackboard';

  values = new Map<string, number>();

  constructor(props: EntityBlackboardProps) {
    super(EntityBlackboardComponent.componentName);
    this.assign(props);
  }

  recreate(props: EntityBlackboardProps): void {
    this.reset();
    this.assign(props);
  }

  reset(): void {
    super.reset();
    this.values = new Map();
  }

  private assign(props: EntityBlackboardProps): void {
    this.values = new Map(Object.entries(props.values));
  }
}
