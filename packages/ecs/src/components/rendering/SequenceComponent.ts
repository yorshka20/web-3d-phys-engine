import { Component } from '../../core/ecs/Component';
import type { SequenceRun } from '@animation/sequence/evaluate';

export interface SequenceComponentProps {
  run?: SequenceRun;
  playing?: boolean;
  speed?: number;
  camera?: boolean;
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
  // Whether its camera track takes the view (SequenceCameraSystem)
  camera: boolean;

  constructor(props: SequenceComponentProps = {}) {
    super(SequenceComponent.componentName);
    this.run = props.run;
    this.playing = props.playing ?? false;
    this.speed = props.speed ?? 1;
    this.camera = props.camera ?? true;
  }

  recreate(props: SequenceComponentProps = {}): void {
    this.reset();
    this.run = props.run;
    this.playing = props.playing ?? false;
    this.speed = props.speed ?? 1;
    this.camera = props.camera ?? true;
  }

  reset(): void {
    super.reset();
    this.run = undefined;
    this.playing = false;
    this.speed = 1;
    this.camera = true;
  }
}
