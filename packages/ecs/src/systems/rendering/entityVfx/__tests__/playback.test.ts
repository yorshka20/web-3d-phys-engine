import type { EntityVfx } from '@renderer/assets/vfx/entityTypes';
import { describe, expect, it } from 'vitest';
import { EntityVfxEvent, playbackTimes, resolvePlayback } from '../playback';
import { additive, dissolve, setParams } from './fixtures';

const play = (name: string, at: number): EntityVfxEvent => ({
  kind: 'play',
  name,
  at,
  helper: 0,
  force: false,
});
const stop = (name: string, at: number, force = false): EntityVfxEvent => ({
  kind: 'stop',
  name,
  at,
  helper: 0,
  force,
});

function library(...effects: EntityVfx[]) {
  const byName = new Map(effects.map((e) => [e.name, e]));
  return (name: string) => byName.get(name);
}

const names = (effects: ReturnType<typeof library>, events: EntityVfxEvent[], now: number) =>
  resolvePlayback(effects, events, now).map((p) => p.name);

describe('resolvePlayback', () => {
  it('ends a non-looping effect after its duration, and holds a looping one until stopped', () => {
    const effects = library(additive({ name: 'once' }), dissolve({ name: 'loop' }));
    const events = [play('once', 1), play('loop', 1)];
    expect(names(effects, events, 1.5)).toEqual(['once', 'loop']);
    expect(names(effects, events, 1.8)).toEqual(['loop']);
    expect(names(effects, events, 100)).toEqual(['loop']);
    expect(names(effects, [...events, stop('loop', 2)], 2)).toEqual([]);
  });

  it('plays the end curves on a stop that is not forced, and skips them on a forced one', () => {
    const effects = library(dissolve({ useEndCurve: true, endDuration: 0.5 }));
    const stopped = resolvePlayback(effects, [play('appear', 0), stop('appear', 2)], 2.2);
    expect(stopped).toHaveLength(1);
    expect(stopped[0].endAt).toBe(2);
    expect(playbackTimes(stopped[0], 2.2)).toEqual({
      passTime: 0.6,
      loopTime: expect.closeTo(1.4, 9),
      endTime: expect.closeTo(0.2, 9),
    });
    // A second stop while ending does not restart the ending
    expect(
      resolvePlayback(effects, [play('appear', 0), stop('appear', 2), stop('appear', 2.3)], 2.4)[0]
        .endAt,
    ).toBe(2);
    expect(names(effects, [play('appear', 0), stop('appear', 2)], 2.5)).toEqual([]);
    expect(names(effects, [play('appear', 0), stop('appear', 2, true)], 2.1)).toEqual([]);
  });

  it('enters the ending by itself when a non-looping effect has end curves', () => {
    const effects = library(additive({ useEndCurve: true, endDuration: 0.5 }));
    const [p] = resolvePlayback(effects, [play('overlay', 0)], 1);
    expect(p.endAt).toBeCloseTo(0.72);
    expect(names(effects, [play('overlay', 0)], 1.3)).toEqual([]);
  });

  it('restarts an effect played again', () => {
    const effects = library(additive());
    const [p] = resolvePlayback(effects, [play('overlay', 0), play('overlay', 0.5)], 1);
    expect(p.playAt).toBe(0.5);
  });

  it('stops the keyword effects a new one cannot share the materials with', () => {
    const exclusive = dissolve({ name: 'a' });
    const shareable = dissolve({ name: 'b', allowSimultaneous: true, rendererMask: 1 });
    const otherRenderers = dissolve({ name: 'c', allowSimultaneous: true, rendererMask: 2 });
    const sameRenderers = dissolve({ name: 'd', allowSimultaneous: true, rendererMask: 1 });
    const overlay = additive({ loop: true });
    const effects = library(exclusive, shareable, otherRenderers, sameRenderers, overlay);

    // A new exclusive effect stops every keyword effect, not the overlay
    expect(names(effects, [play('b', 0), play('overlay', 0), play('a', 1)], 1)).toEqual([
      'overlay',
      'a',
    ]);
    // A shareable one stops an exclusive one
    expect(names(effects, [play('a', 0), play('b', 1)], 1)).toEqual(['b']);
    // Two shareable ones coexist on disjoint renderers, not on the same ones
    expect(names(effects, [play('b', 0), play('c', 1)], 1)).toEqual(['b', 'c']);
    expect(names(effects, [play('b', 0), play('d', 1)], 1)).toEqual(['d']);
  });

  it('is a function of the calls up to now', () => {
    const effects = library(dissolve());
    const events = [play('appear', 1), stop('appear', 3)];
    expect(names(effects, events, 0.5)).toEqual([]);
    expect(names(effects, events, 2)).toEqual(['appear']);
    expect(names(effects, events, 3)).toEqual([]);
  });
});

describe('resolvePlayback: writes that outlive the effect', () => {
  it('keeps a set-params effect past its FinalStop until it plays again', () => {
    const effects = library(setParams(), setParams({ name: 'restoring', restoreOnStop: true }));
    const events = [play('params', 0), play('restoring', 0)];
    // Start 1 s, then Ending 1 s, then final
    expect(names(effects, events, 1.5)).toEqual(['params', 'restoring']);
    const [held] = resolvePlayback(effects, events, 10);
    expect(held.name).toBe('params');
    expect(held.finalAt).toBe(2);
    expect(playbackTimes(held, 10).passTime).toBe(1);
    // A forced stop finalizes it at once, a replay starts it over
    const forced = resolvePlayback(effects, [play('params', 0), stop('params', 0.5, true)], 3)[0];
    expect(forced.finalAt).toBe(0.5);
    expect(playbackTimes(forced, 3).passTime).toBe(0.5);
    const replayed = resolvePlayback(effects, [...events, play('params', 4)], 4.25)[0];
    expect(replayed.finalAt).toBeUndefined();
  });
});
