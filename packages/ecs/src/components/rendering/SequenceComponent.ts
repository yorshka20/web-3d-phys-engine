import { Component } from '../../core/ecs/Component';
import type { SequenceRun } from '@animation/sequence/evaluate';

export interface SequenceComponentProps {
  run?: SequenceRun;
  playing?: boolean;
  speed?: number;
}

/**
 * A timeline that poses the entity in place of its animation graph (SkeletalAnimationSystem):
 * while it holds a run, the graph waits where it was, and takes over again once the component
 * goes.
 */
export class SequenceComponent extends Component {
  static componentName = 'Sequence';

  run: SequenceRun | undefined;
  playing: boolean;
  speed: number;

  constructor(props: SequenceComponentProps = {}) {
    super(SequenceComponent.componentName);
    this.run = props.run;
    this.playing = props.playing ?? false;
    this.speed = props.speed ?? 1;
  }

  recreate(props: SequenceComponentProps = {}): void {
    this.reset();
    this.run = props.run;
    this.playing = props.playing ?? false;
    this.speed = props.speed ?? 1;
  }

  reset(): void {
    super.reset();
    this.run = undefined;
    this.playing = false;
    this.speed = 1;
  }
}
