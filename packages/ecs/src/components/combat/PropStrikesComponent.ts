import { Component } from '../../core/ecs/Component';

/**
 * What a strike of a cast does to the loose props (PropDynamicsSystem):
 * - `pull`: once, every prop within `radius` metres of the center is thrown toward it, landing
 *   `share` of the way in after `flight` seconds; the center is the caster's, or that of the
 *   entity the cast spawned last (where the skill was released);
 * - `sweep`: while the strike lasts, the caster's weapon blade hits what it passes through
 *   (WeaponBladeComponent), each prop at most once, carrying it along at `transfer` times the
 *   blade's speed there and lifting it `lift` metres a second.
 */
export type StrikeEffect =
  | { kind: 'pull'; radius: number; share: number; flight: number; center: 'caster' | 'spawned' }
  | { kind: 'sweep'; transfer: number; lift: number };

/** A strike going on: its effect, whether a one-off effect has been dealt, and what it hit. */
export interface PropStrike {
  effect: StrikeEffect;
  dealt: boolean;
  hits: Set<number>;
}

/**
 * The strikes of a character's casts going on now. A combat hook opens each as a state of the
 * cast (CombatAction `strike`) and its end takes it away; PropDynamicsSystem deals them.
 */
export class PropStrikesComponent extends Component {
  static componentName = 'PropStrikes';

  active: PropStrike[] = [];

  constructor() {
    super(PropStrikesComponent.componentName);
  }

  recreate(): void {
    this.reset();
  }

  reset(): void {
    super.reset();
    this.active = [];
  }
}
