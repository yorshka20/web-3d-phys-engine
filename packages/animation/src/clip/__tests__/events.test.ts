import { describe, expect, it } from 'vitest';
import { type ClipEvent, clipEventsPassed } from '../events';

const at = (time: number): ClipEvent => ({
  time,
  functionName: String(time),
  stringParameter: '',
  floatParameter: 0,
  intParameter: 0,
});
const EVENTS = [at(0), at(0.5), at(1)];

function passed(from: number, to: number, wraps: number): number[] {
  const out: ClipEvent[] = [];
  clipEventsPassed(EVENTS, 1, from, to, wraps, out);
  return out.map((event) => event.time);
}

describe('clipEventsPassed', () => {
  it('fires what the playhead reaches: open at the start, closed at the end', () => {
    expect(passed(0, 0.5, 0)).toEqual([0.5]);
    expect(passed(0.5, 0.9, 0)).toEqual([]);
    expect(passed(-1, 0.2, 0)).toEqual([0]);
  });

  it('runs through the loop boundaries in order', () => {
    expect(passed(0.6, 0.1, 1)).toEqual([1, 0]);
    expect(passed(0.6, 0.1, 2)).toEqual([1, 0, 0.5, 1, 0]);
  });
});
