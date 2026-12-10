import { describe, expect, it } from 'vitest';
import { PropPile } from '../../../components/physics/PropPile';

const FLAT = [0, 0, 0, 1];

describe('PropPile', () => {
  it('stacks props in a cell and lifts them from the top', () => {
    const pile = new PropPile(4, 1);
    pile.add(0, [0.2, 0, 0.2], FLAT, 0.1);
    pile.add(1, [0.5, 0.1, 0.5], FLAT, 0.1);
    pile.add(2, [3.5, 0, 0.5], FLAT, 0.1);
    expect(pile.topAt(0.9, 0.9)).toBeCloseTo(0.15);
    expect(pile.topAt(3.1, 0.1)).toBeCloseTo(0.05);
    expect(pile.topAt(1.5, 0.5)).toBeUndefined();

    pile.lift(
      [0, 0, 0],
      1,
      () => 1,
      (out, offset, position) => out.set([position[0], 1, 0], offset),
      { individual: Infinity },
      1,
    );
    // The far cell is out of reach; the near one loses its top prop
    expect(pile.topAt(0.5, 0.5)).toBeCloseTo(0.05);
    expect(pile.topAt(3.5, 0.5)).toBeCloseTo(0.05);
    const left: [number, number[]][] = [];
    pile.release(10, (index, velocity, offset) =>
      left.push([index, [...velocity.subarray(offset, offset + 3)]]),
    );
    expect(left).toEqual([[1, [0.5, 1, 0]]]);
    expect(pile.holds(1)).toBe(false);
    expect(pile.holds(0)).toBe(true);
  });

  it('releases a budget a call and skips props put elsewhere meanwhile', () => {
    const pile = new PropPile(3, 1);
    for (let i = 0; i < 3; i++) pile.add(i, [0.5, i * 0.1, 0.5], FLAT, 0.1);
    pile.lift(
      [0.5, 0, 0.5],
      1,
      () => Infinity,
      () => {},
      { individual: Infinity },
      1,
    );
    expect(pile.topAt(0.5, 0.5)).toBeUndefined();
    pile.remove(1);
    const left: number[] = [];
    pile.release(1, (index) => left.push(index));
    expect(left).toEqual([2]);
    pile.release(5, (index) => left.push(index));
    expect(left).toEqual([2, 0]);
    expect(pile.size).toBe(0);
  });

  it('forgets a removed prop and lowers its heap', () => {
    const pile = new PropPile(2, 1);
    pile.add(0, [0.5, 0, 0.5], FLAT, 0.1);
    pile.add(1, [0.5, 0.1, 0.5], FLAT, 0.1);
    pile.remove(1);
    expect(pile.topAt(0.5, 0.5)).toBeCloseTo(0.05);
    pile.remove(0);
    expect(pile.topAt(0.5, 0.5)).toBeUndefined();
  });

  it('flies what a lift does not give bodies and lands it back in a heap', () => {
    const pile = new PropPile(3, 1);
    for (let i = 0; i < 3; i++) pile.add(i, [0.5, i * 0.1, 0.5], FLAT, 0.1);
    pile.lift(
      [0.5, 0, 0.5],
      1,
      () => Infinity,
      (out, offset) => out.set([2, 3, 0], offset),
      { individual: 1 },
      1,
    );
    expect(pile.airborne).toBe(2);
    const bodies: number[] = [];
    pile.release(5, (index) => bodies.push(index));
    expect(bodies).toEqual([2]);
    let moved = 0;
    for (let frame = 0; frame < 300 && pile.airborne > 0; frame++) {
      pile.advance(1 / 60, 9.81, 1, () => moved++);
    }
    expect(moved).toBeGreaterThan(2);
    expect(pile.airborne).toBe(0);
    expect(pile.size).toBe(2);
    // Carried across by the drift and back down to the ground the column stood on
    const x = pile.pose[0];
    expect(x).toBeGreaterThan(1);
    expect(pile.pose[1]).toBeGreaterThanOrEqual(0);
    expect(pile.pose[1]).toBeLessThan(0.2);
  });

  it('slides what lands on a steep heap down its side, so heaps stand as cones', () => {
    const pile = new PropPile(200, 1);
    for (let i = 0; i < 200; i++) {
      pile.add(i, [0.5, 0.05, 0.5], FLAT, 0.1);
    }
    // A column would stand 20 high; a cone of slope REPOSE spreads them over the cells around
    const peak = pile.topAt(0.5, 0.5)!;
    expect(peak).toBeLessThan(3);
    expect(pile.topAt(1.5, 0.5)).toBeDefined();
    expect(pile.topAt(1.5, 0.5)!).toBeLessThan(peak);
    expect(pile.size).toBe(200);
  });
});
