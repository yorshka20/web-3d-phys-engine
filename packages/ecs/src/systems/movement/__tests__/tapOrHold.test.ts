import { describe, expect, it } from 'vitest';
import { TapOrHold } from '../tapOrHold';

describe('TapOrHold', () => {
  const dt = 0.05;

  it('holds a direction back from a stand, and turns a quick release into a tap', () => {
    const input = new TapOrHold(0.15);
    expect(input.update([1, 0], true, dt)).toEqual({ move: [0, 0], tap: undefined });
    expect(input.update([1, 0], true, dt)).toEqual({ move: [0, 0], tap: undefined });
    expect(input.update([0, 0], true, dt)).toEqual({ move: [0, 0], tap: [1, 0] });
    expect(input.update([0, 0], true, dt).tap).toBeUndefined();
  });

  it('moves once the direction is held past the window, and a release then is no tap', () => {
    const input = new TapOrHold(0.15);
    input.update([0, 1], true, dt);
    input.update([0, 1], true, dt);
    expect(input.update([0, 1], true, dt).move).toEqual([0, 1]);
    // It no longer stands once moving; the direction keeps going through
    expect(input.update([1, 0], false, dt).move).toEqual([1, 0]);
    expect(input.update([0, 0], false, dt).tap).toBeUndefined();
  });

  it('lets a direction asked while not standing through at once', () => {
    const input = new TapOrHold(0.15);
    expect(input.update([0, 1], false, dt).move).toEqual([0, 1]);
    expect(input.update([0, 0], false, dt).tap).toBeUndefined();
  });
});
