import { Component } from '../../core/ecs/Component';
import type { AnimGraphInstance, AnimPlayback } from '@animation/graph/program';

/** A clip played by hand (entities/clipPlayback.ts): which, as which state, looped or held. */
export interface ClipPick {
  clip: string;
  state: string | undefined;
  loop: boolean;
}

export interface AnimGraphComponentProps {
  graph?: AnimGraphInstance;
  playing?: boolean;
  speed?: number;
}

/**
 * The animation graph a skinned entity plays (SkeletalAnimationSystem): its run of the graph,
 * and whether and how fast its clocks move. Whoever decides what the entity plays replaces
 * `graph`; a skeleton without one holds its bind pose.
 */
export class AnimGraphComponent extends Component {
  static componentName = 'AnimGraph';

  graph: AnimGraphInstance | undefined;
  playing: boolean;
  speed: number;
  // What the graph's current state plays, as of this frame's evaluation; undefined before the
  // first, without a graph, or while that clip is not attached
  current: AnimPlayback | undefined = undefined;
  // The pick `graph` plays when it plays one clip by hand; undefined for any other graph
  pick: ClipPick | undefined = undefined;

  constructor(props: AnimGraphComponentProps = {}) {
    super(AnimGraphComponent.componentName);
    this.graph = props.graph;
    this.playing = props.playing ?? true;
    this.speed = props.speed ?? 1;
  }

  recreate(props: AnimGraphComponentProps = {}): void {
    this.reset();
    this.graph = props.graph;
    this.playing = props.playing ?? true;
    this.speed = props.speed ?? 1;
  }

  reset(): void {
    super.reset();
    this.graph = undefined;
    this.playing = true;
    this.speed = 1;
    this.current = undefined;
    this.pick = undefined;
  }
}
