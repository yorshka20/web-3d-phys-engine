import { Component } from '../../core/ecs/Component';

export interface ModeModel {
  // The combat mode (CombatModeDef.id) that draws the character with this model
  mode: string;
  // Id of the entity carrying the model, posed from the character (PoseSourceComponent)
  entity: string;
}

export interface ModeModelsComponentProps {
  models: readonly ModeModel[];
  // The character's mesh instances a mode model stands in for: its body, not the props mounted
  // on it
  body: readonly number[];
}

/**
 * The models a character's combat modes draw it with: while such a mode is on, its model shows
 * and the character's body hides (CombatStatesComponent: entering the mode does it).
 */
export class ModeModelsComponent extends Component {
  static componentName = 'ModeModels';

  models: readonly ModeModel[];
  body: readonly number[];
  // The mode models showing now
  replacing = 0;

  constructor(props: ModeModelsComponentProps) {
    super(ModeModelsComponent.componentName);
    this.models = props.models;
    this.body = props.body;
  }

  recreate(props: ModeModelsComponentProps): void {
    this.reset();
    this.models = props.models;
    this.body = props.body;
  }

  reset(): void {
    super.reset();
    this.models = [];
    this.body = [];
    this.replacing = 0;
  }
}
