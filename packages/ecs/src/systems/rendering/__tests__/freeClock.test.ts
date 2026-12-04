import { sceneSettings } from '@renderer/webGPU/renderer/sceneSettings';
import { afterEach, describe, expect, it } from 'vitest';
import { freeClockTime } from '../freeClock';

describe('freeClockTime', () => {
  afterEach(() => {
    sceneSettings.shaderClock = undefined;
  });

  it('advances a running clock by the frame time', () => {
    expect(freeClockTime(false, 1, 0.25)).toBe(1.25);
  });

  it('holds a paused clock where its owner set it', () => {
    expect(freeClockTime(true, 1, 0.25)).toBe(1);
    sceneSettings.shaderClock = 3;
    expect(freeClockTime(true, 1, 0.25)).toBe(1);
  });

  it('stands a running clock at the frozen presentation time', () => {
    sceneSettings.shaderClock = 3;
    expect(freeClockTime(false, 1, 0.25)).toBe(3);
    expect(freeClockTime(undefined, 3, 0.25)).toBe(3);
  });
});
