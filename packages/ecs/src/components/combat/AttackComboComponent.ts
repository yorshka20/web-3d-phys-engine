import { Component } from '../../core/ecs/Component';

/** One segment of a combo: the graph state it plays in and how long it keeps the chain open. */
export interface AttackComboSegment {
  state: string;
  // Seconds from the segment's start within which an attack goes on to the next segment
  window: number;
}

export interface AttackComboProps {
  // The graph's float parameter naming the segment an attack asked now plays, from 0
  param: string;
  segments: readonly AttackComboSegment[];
}

/**
 * Where a character stands in its attack combo (AttackComboSystem): an attack asked while the
 * last segment's window is open plays the next segment, otherwise the chain starts over. The
 * chain outlives whatever the character does in between (a dodge, a step) until its window
 * closes or something breaks it (breakChain).
 */
export class AttackComboComponent extends Component {
  static componentName = 'AttackCombo';

  param = '';
  segments: readonly AttackComboSegment[] = [];
  // The segment the next attack plays, and the seconds the chain stays open for it
  next = 0;
  remaining = 0;
  // The graph's state when last seen
  graphState: string | undefined = undefined;

  constructor(props: AttackComboProps) {
    super(AttackComboComponent.componentName);
    this.param = props.param;
    this.segments = [...props.segments];
  }

  /** Ends the chain: the next attack starts the combo over. */
  breakChain(): void {
    this.next = 0;
    this.remaining = 0;
  }

  recreate(props: AttackComboProps): void {
    this.reset();
    this.param = props.param;
    this.segments = [...props.segments];
  }

  reset(): void {
    super.reset();
    this.param = '';
    this.segments = [];
    this.breakChain();
    this.graphState = undefined;
  }
}
