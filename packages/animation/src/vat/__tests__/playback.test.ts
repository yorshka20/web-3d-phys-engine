import { describe, expect, it } from 'vitest';
import { type VatAnimation, VatPlayback } from '../playback';

// Rows at 10 per second: close (rows 0..10) settles into close_idle, open (20..30) into a
// looping open_idle (40..60)
const MACHINE: VatAnimation = {
  frameRate: 10,
  initial: 'close',
  states: new Map([
    [
      'close',
      { start: 0, length: 1, loop: false, speed: 1, next: { state: 'close_idle', exitTime: 1 } },
    ],
    ['close_idle', { start: 12, length: 0.1, loop: false, speed: 1 }],
    [
      'open',
      { start: 20, length: 1, loop: false, speed: 1, next: { state: 'open_idle', exitTime: 1 } },
    ],
    ['open_idle', { start: 40, length: 2, loop: true, speed: 1 }],
  ]),
};

describe('VatPlayback', () => {
  it('plays the initial state and moves on at its exit time, keeping the time left over', () => {
    const playback = new VatPlayback(MACHINE);
    expect(playback.frame()).toBe(0);
    playback.advance(0.55);
    expect(playback.frame()).toBeCloseTo(5.5);
    playback.advance(0.5);
    expect(playback.current).toBe('close_idle');
    expect(playback.frame()).toBeCloseTo(12.5);
    playback.advance(5);
    expect(playback.frame()).toBeCloseTo(13);
  });

  it('loops a looping clip within its length', () => {
    const playback = new VatPlayback(MACHINE);
    playback.request('open');
    playback.advance(1 + 2.5);
    expect(playback.current).toBe('open_idle');
    expect(playback.frame()).toBeCloseTo(45);
  });

  it('keeps playing a request it is already on its way through', () => {
    const playback = new VatPlayback(MACHINE);
    playback.request('open');
    playback.advance(0.3);
    playback.request('open');
    expect(playback.frame()).toBeCloseTo(23);
    playback.advance(1);
    playback.request('open');
    expect(playback.current).toBe('open_idle');
  });

  it('starts any other request from its beginning', () => {
    const playback = new VatPlayback(MACHINE);
    playback.request('open');
    playback.advance(1.5);
    playback.request('close');
    expect(playback.current).toBe('close');
    expect(playback.frame()).toBe(0);
  });
});
