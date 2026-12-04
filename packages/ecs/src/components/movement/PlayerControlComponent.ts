import { Component } from '../../core/ecs/Component';

/**
 * Marks the entity the player's keys move (PlayerControlSystem writes its MoveIntentComponent),
 * relative to where the active camera looks.
 */
export class PlayerControlComponent extends Component {
  static componentName = 'PlayerControl';

  constructor() {
    super(PlayerControlComponent.componentName);
  }

  recreate(): void {
    this.reset();
  }
}
