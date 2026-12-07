import { Component } from '../../core/ecs/Component';
import { Layers } from './layers';

// A stretch of a segment's clock, seconds from the segment's start: [start, end)
export interface AttackComboWindow {
  start: number;
  end: number;
}

/**
 * One segment of a combo: the graph states it plays in and its timing, the way the authored skill
 * timeline gives it (ComboCacheAction, AllowNextSkillAction, the exclusive frame).
 */
export interface AttackComboSegment {
  // The skill it casts
  skill: string;
  // Its parts' states in order; entering the first begins the segment
  states: readonly string[];
  // Within each window an attack goes on to that segment (an index into the combo); outside
  // them it starts the combo over
  chains: readonly (AttackComboWindow & { next: number })[];
  // Seconds after which anything may cut the segment short
  exclusive: number;
  // Before that, within each window, the segments listed may
  allows: readonly (AttackComboWindow & { next: readonly number[] })[];
}

// A segment's timing, as a skill's timeline gives it
export type AttackComboTiming = Omit<AttackComboSegment, 'states' | 'skill'>;

export interface AttackComboProps {
  // The graph's float parameter naming the segment an attack asked now plays, from 0, and its
  // bool parameter for whether that attack may cut the segment under way short
  param: string;
  openParam: string;
  segments: readonly AttackComboSegment[];
  // The segment an attack starts the combo with; default 0
  start?: number;
}

/**
 * Where a character stands in its attack combo (AttackComboSystem): the segment last begun and
 * the seconds since. Its clock runs on whatever the character does next (a dodge, a step), so
 * the chain outlives the segment until its window closes or something breaks it (breakChain).
 */
export class AttackComboComponent extends Component {
  static componentName = 'AttackCombo';

  param = '';
  openParam = '';
  segments: readonly AttackComboSegment[] = [];
  // The segment an attack starts the combo with, unless a combat mode lays another over it
  base = 0;
  starts = new Layers<number>();
  // The segment last begun, -1 for none, and the seconds since it began
  segment = -1;
  elapsed = 0;
  // Whether the segment last begun still chains on (a combat mode ending cuts the chain through
  // its own attacks: the next attack starts afresh)
  chained = true;
  // The graph's state when last seen
  graphState: string | undefined = undefined;

  constructor(props: AttackComboProps) {
    super(AttackComboComponent.componentName);
    this.assign(props);
  }

  /** The segment an attack starts the combo with now. */
  get start(): number {
    return this.starts.top ?? this.base;
  }

  /** The segment an attack asked now plays. */
  get next(): number {
    const segment = this.segments[this.segment];
    const chain = this.chained ? segment?.chains.find((window) => this.within(window)) : undefined;
    return chain?.next ?? this.start;
  }

  /** Whether an attack asked now may cut the segment begun last short. */
  get open(): boolean {
    const segment = this.segments[this.segment];
    if (!segment || this.elapsed >= segment.exclusive) return true;
    const next = this.next;
    return segment.allows.some((window) => this.within(window) && window.next.includes(next));
  }

  /** Begins `segment`, on its own clock. */
  begin(segment: number): void {
    this.segment = segment;
    this.elapsed = 0;
    this.chained = true;
  }

  /** Ends the chain: the next attack starts the combo over. */
  breakChain(): void {
    this.segment = -1;
    this.elapsed = 0;
    this.chained = true;
  }

  /** Keeps the segment under way but ends its chain: the next attack starts afresh. */
  cutChain(): void {
    this.chained = false;
  }

  recreate(props: AttackComboProps): void {
    this.reset();
    this.assign(props);
  }

  reset(): void {
    super.reset();
    this.param = '';
    this.openParam = '';
    this.segments = [];
    this.base = 0;
    this.starts.clear();
    this.breakChain();
    this.graphState = undefined;
  }

  private assign(props: AttackComboProps): void {
    this.param = props.param;
    this.openParam = props.openParam;
    this.segments = [...props.segments];
    this.base = props.start ?? 0;
  }

  private within(window: AttackComboWindow): boolean {
    return this.elapsed >= window.start && this.elapsed < window.end;
  }
}
