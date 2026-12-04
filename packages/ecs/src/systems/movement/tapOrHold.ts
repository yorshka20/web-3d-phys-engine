/**
 * Tells a tap of the direction keys from a hold, for a character standing still: a direction
 * asked from a stand is held back for `window` seconds; let go within it, it was a tap (a turn
 * on the spot toward it), still held after it, it was a move and goes through from then on.
 * A direction asked while not standing goes through at once.
 */
export class TapOrHold {
  private held = 0;
  private fromStand = false;
  private readonly last: [number, number] = [0, 0];

  constructor(private readonly window: number) {}

  /**
   * Feeds this frame's asked direction (zero for none) and whether the character stands;
   * returns the direction to move in, and the tap's direction on the frame a tap ends.
   */
  update(
    direction: readonly [number, number],
    standing: boolean,
    deltaTime: number,
  ): { move: [number, number]; tap: [number, number] | undefined } {
    const [x, z] = direction;
    if (x === 0 && z === 0) {
      const tapped = this.fromStand && this.held > 0 && this.held < this.window;
      this.held = 0;
      return { move: [0, 0], tap: tapped ? [this.last[0], this.last[1]] : undefined };
    }
    if (this.held === 0) this.fromStand = standing;
    this.held += deltaTime;
    this.last[0] = x;
    this.last[1] = z;
    const waiting = this.fromStand && this.held < this.window;
    return { move: waiting ? [0, 0] : [x, z], tap: undefined };
  }
}
