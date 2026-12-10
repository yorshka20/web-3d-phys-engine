import { mersenne } from 'pure-rand/generator/mersenne';
import { Component } from '../../core/ecs/Component';

/** What of the scene's weather an emitter lets fall. */
export type PropEmitterSource = 'leaves';

export interface PropEmitterProps {
  source: PropEmitterSource;
  // Props a second while the weather asks for them
  rate: number;
  // What each prop's size is drawn from, times its kind's
  size: [number, number];
  // World units: the disc about the focus they are let go over, and how high above it
  radius: number;
  height: number;
  seed: number;
}

/**
 * Lets the props of its entity's field (RigidPropsComponent, all dormant at first) fall one by
 * one about the scene's focus while the weather asks for them (PropEmitterSystem): each lands and
 * stays where it fell, until the field has none dormant left and the oldest is let go again.
 */
export class PropEmitterComponent extends Component {
  static componentName = 'PropEmitter';

  source: PropEmitterSource = 'leaves';
  rate = 0;
  size: [number, number] = [1, 1];
  radius = 0;
  height = 0;
  // The prop let go next (the oldest once none is dormant), and the fraction of a prop owed
  next = 0;
  owed = 0;
  generator = mersenne(0);

  constructor(props: PropEmitterProps) {
    super(PropEmitterComponent.componentName);
    this.assign(props);
  }

  recreate(props: PropEmitterProps): void {
    this.reset();
    this.assign(props);
  }

  reset(): void {
    super.reset();
    this.source = 'leaves';
    this.rate = 0;
    this.size = [1, 1];
    this.radius = 0;
    this.height = 0;
    this.next = 0;
    this.owed = 0;
    this.generator = mersenne(0);
  }

  private assign(props: PropEmitterProps): void {
    this.source = props.source;
    this.rate = props.rate;
    this.size = [props.size[0], props.size[1]];
    this.radius = props.radius;
    this.height = props.height;
    this.generator = mersenne(props.seed);
  }
}
