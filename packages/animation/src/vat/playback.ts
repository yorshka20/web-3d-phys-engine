/**
 * One state of a vertex animation: it plays a clip stored as consecutive rows of the
 * animation's texture, one row per frame.
 */
export interface VatState {
  /** The clip's first row. */
  readonly start: number;
  /** The clip's duration in seconds. */
  readonly length: number;
  readonly loop: boolean;
  readonly speed: number;
  /** Where the state goes by itself once its normalized time reaches `exitTime`. */
  readonly next?: { readonly state: string; readonly exitTime: number };
}

/** A vertex animation's state machine over the rows of its texture. */
export interface VatAnimation {
  /** Rows per second of clip time. */
  readonly frameRate: number;
  readonly initial: string;
  readonly states: ReadonlyMap<string, VatState>;
}

/**
 * Where one object stands in a VatAnimation: its state and the time spent in it. Asked for a
 * state it is already on its way through (in it, or in one the state leads to by itself), it
 * keeps playing; any other request starts that state from its beginning.
 */
export class VatPlayback {
  private name: string;
  private state: VatState;
  private time = 0;

  constructor(readonly animation: VatAnimation) {
    this.name = animation.initial;
    this.state = stateOf(animation, animation.initial);
  }

  get current(): string {
    return this.name;
  }

  request(name: string): void {
    const { states } = this.animation;
    let step: string | undefined = name;
    for (let hops = 0; step !== undefined && hops <= states.size; hops++) {
      if (step === this.name) return;
      step = stateOf(this.animation, step).next?.state;
    }
    this.enter(name);
  }

  advance(seconds: number): void {
    this.time += seconds;
    // A chain of transitions that all fire at once ends after one visit per state
    for (let hops = 0; hops < this.animation.states.size; hops++) {
      const { next, length, speed } = this.state;
      if (!next) return;
      const exit = (next.exitTime * length) / speed;
      if (this.time < exit) return;
      const left = this.time - exit;
      this.enter(next.state);
      this.time = left;
    }
  }

  /** The texture row on show: fractional, between that row and the one after it. */
  frame(): number {
    const { start, length, loop, speed } = this.state;
    const time = this.time * speed;
    const clip = length <= 0 ? 0 : loop ? time % length : Math.min(time, length);
    return start + clip * this.animation.frameRate;
  }

  private enter(name: string): void {
    this.name = name;
    this.state = stateOf(this.animation, name);
    this.time = 0;
  }
}

function stateOf(animation: VatAnimation, name: string): VatState {
  const state = animation.states.get(name);
  if (!state) throw new Error(`[vat] no state ${name}`);
  return state;
}
