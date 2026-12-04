import { Component } from '../../core/ecs/Component';

export type Gait = 'walk' | 'run' | 'sprint';

/**
 * Where an entity wants to go this frame, whoever decides it (the player's input, later an
 * AI): a direction on the ground plane, in world space, whose length — at most 1 — is the share
 * of the gait's speed it asks for. CharacterMovementSystem turns it into motion.
 */
export class MoveIntentComponent extends Component {
  static componentName = 'MoveIntent';

  // World x / z
  readonly direction: [number, number] = [0, 0];
  gait: Gait = 'run';
  // Asks for a jump this frame: an edge, not a held key
  jump = false;

  constructor() {
    super(MoveIntentComponent.componentName);
  }

  recreate(): void {
    this.reset();
  }

  reset(): void {
    super.reset();
    this.direction[0] = 0;
    this.direction[1] = 0;
    this.gait = 'run';
    this.jump = false;
  }
}
