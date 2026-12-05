import { describe, expect, it } from 'vitest';
import { keepEqual } from '../keepEqual';

describe('keepEqual', () => {
  it('returns the previous value when the next one is deep-equal', () => {
    const previous = { list: [{ id: 'a', on: true }], label: 'x' };
    const next = { list: [{ id: 'a', on: true }], label: 'x' };
    expect(keepEqual(previous, next)).toBe(previous);
  });

  it('keeps the unchanged parts of a changed value', () => {
    const previous = { list: [{ id: 'a' }, { id: 'b' }], meta: { n: 1 } };
    const next = { list: [{ id: 'a' }, { id: 'c' }], meta: { n: 1 } };
    const merged = keepEqual(previous, next);
    expect(merged).not.toBe(previous);
    expect(merged).toEqual(next);
    expect(merged.meta).toBe(previous.meta);
    expect(merged.list[0]).toBe(previous.list[0]);
    expect(merged.list[1]).toEqual({ id: 'c' });
  });

  it('sees added, removed and undefined-valued keys as changes', () => {
    expect(keepEqual<Record<string, unknown>>({ a: 1 }, { a: 1, b: undefined })).toEqual({
      a: 1,
      b: undefined,
    });
    const previous: Record<string, unknown> = { a: 1, b: 2 };
    expect(keepEqual(previous, { a: 1 })).not.toBe(previous);
  });

  it('sees a shorter array as a change', () => {
    const previous = [1, 2, 3];
    expect(keepEqual(previous, [1, 2])).toEqual([1, 2]);
  });

  it('compares class instances by identity', () => {
    class Box {
      constructor(public value: number) {}
    }
    const previous = new Box(1);
    const next = new Box(1);
    expect(keepEqual(previous, next)).toBe(next);
  });
});
