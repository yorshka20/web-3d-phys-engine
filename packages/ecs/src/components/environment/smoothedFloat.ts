/**
 * The client's Beyond.SmoothedFloat (Common.Beyond/Beyond/SmoothedFloat.cs): a value that
 * follows its target with Mathf.SmoothDamp and snaps onto it once within 0.001. Every wetness
 * channel of a character is one, so the engine's channels reach their targets on the game's
 * curve and settle exactly where the game's do.
 */
export class SmoothedFloat {
  target: number;
  value: number;
  speed = 0;
  smoothTime = 0;
  private threshold = 0;
  private reached = true;
  private dirty = true;

  constructor(initial = 0) {
    this.target = initial;
    this.value = initial;
  }

  reset(initial = 0): void {
    this.target = initial;
    this.value = initial;
    this.speed = 0;
    this.smoothTime = 0;
    this.threshold = 0;
    this.reached = true;
    this.dirty = true;
  }

  /**
   * A new target. `saveSpeed` keeps the current velocity when the new target lies on the same
   * side as the old one; `immediate` jumps onto it.
   */
  setTarget(target: number, immediate = false, saveSpeed = false): void {
    if (this.dirty || this.threshold <= Math.abs(target - this.target)) {
      this.dirty = true;
    } else {
      this.dirty = false;
      if (!immediate) return;
    }
    if ((this.target - this.value) * (target - this.value) <= 0 || !saveSpeed) this.speed = 0;
    this.target = target;
    this.threshold = 0.001;
    if (immediate) {
      this.value = target;
      this.speed = saveSpeed ? this.speed : 0;
    }
    this.reached = Math.abs(this.value - target) < this.threshold;
  }

  /** Step toward the target; true when the value changed (or was set) since the last update. */
  update(deltaTime: number): boolean {
    if (!this.dirty) return false;
    if (!this.reached) {
      const [value, speed] = smoothDamp(
        this.value,
        this.target,
        this.speed,
        this.smoothTime,
        deltaTime,
      );
      this.value = value;
      this.speed = speed;
      if (Math.abs(value - this.target) < this.threshold) {
        this.reached = true;
        this.value = this.target;
      }
    }
    if (this.reached) this.dirty = false;
    return true;
  }
}

/**
 * Mathf.SmoothDamp with an unbounded speed: a critically damped spring toward `target`, from
 * Game Programming Gems 4 §1.10 as Unity implements it (the exponential approximated by
 * 1 / (1 + x + 0.48x² + 0.235x³)), never overshooting. Returns the new value and velocity.
 */
export function smoothDamp(
  current: number,
  target: number,
  velocity: number,
  smoothTime: number,
  deltaTime: number,
): [number, number] {
  const time = Math.max(0.0001, smoothTime);
  const omega = 2 / time;
  const x = omega * deltaTime;
  const exp = 1 / (1 + x + 0.48 * x * x + 0.235 * x * x * x);
  const change = current - target;
  const temp = (velocity + omega * change) * deltaTime;
  let newVelocity = (velocity - omega * temp) * exp;
  let output = target + (change + temp) * exp;
  if (target - current > 0 === output > target) {
    output = target;
    newVelocity = deltaTime > 0 ? (output - target) / deltaTime : 0;
  }
  return [output, newVelocity];
}
