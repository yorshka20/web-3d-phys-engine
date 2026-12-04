import { Component } from '../../core/ecs/Component';
import { ToggleTimeline } from '../../systems/animation/parameterToggle';

export interface ParameterToggleComponentProps {
  // Id of the entity whose playing clip drives the toggle
  driver: string;
  // The clip parameter that drives it, by hash
  parameter: number;
  // It is wanted shown while the parameter is at most this
  shownAtMost: number;
  // Clips (by name) whose parameter it does not follow: there it rests as if undriven
  ignoredIn?: RegExp;
  // Clips (by name) in which it shows while the parameter does not drive it; elsewhere it hides
  shownUndrivenIn?: RegExp;
  enabled?: boolean;
}

/**
 * An entity (a weapon in its holder's hand) shown and put away by a parameter of another
 * entity's clip, through the four-state machine of parameterToggle.ts: ParameterToggleSystem
 * runs it over the driver's clip play, writes the entity's own visibility, and plays the
 * transition effects (`appear` / `disappear`, entity render VFX registered on the entity's
 * EntityRenderVfxComponent) on the machine's clock.
 */
export class ParameterToggleComponent extends Component {
  static componentName = 'ParameterToggle';

  driver = '';
  parameter = 0;
  shownAtMost = 0;
  ignoredIn: RegExp | undefined = undefined;
  shownUndrivenIn: RegExp | undefined = undefined;
  // The owner's switch: off keeps the entity hidden whatever the clip wants
  enabled = true;
  // The transition effects, and how long the disappear one keeps the entity drawn
  appear: readonly string[] = [];
  disappear: readonly string[] = [];
  disappearDuration = 0;
  timeline = new ToggleTimeline();

  constructor(props: ParameterToggleComponentProps) {
    super(ParameterToggleComponent.componentName);
    this.apply(props);
  }

  recreate(props: ParameterToggleComponentProps): void {
    this.reset();
    this.apply(props);
  }

  reset(): void {
    super.reset();
    this.driver = '';
    this.parameter = 0;
    this.shownAtMost = 0;
    this.ignoredIn = undefined;
    this.shownUndrivenIn = undefined;
    this.enabled = true;
    this.appear = [];
    this.disappear = [];
    this.disappearDuration = 0;
    this.timeline = new ToggleTimeline();
  }

  private apply(props: ParameterToggleComponentProps): void {
    this.driver = props.driver;
    this.parameter = props.parameter;
    this.shownAtMost = props.shownAtMost;
    this.ignoredIn = props.ignoredIn;
    this.shownUndrivenIn = props.shownUndrivenIn;
    this.enabled = props.enabled ?? true;
  }
}
