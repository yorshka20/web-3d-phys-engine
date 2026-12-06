import { describe, expect, it } from 'vitest';
import { compileAnimGraph } from '../program';
import { singleClipGraph } from '../singleClip';

describe('singleClipGraph', () => {
  it('plays a bare clip with the loop choice', () => {
    expect(singleClipGraph('idle', { loop: false }).root).toEqual({
      kind: 'clip',
      clip: 'idle',
      loop: false,
    });
  });

  it('re-enters a state whose motion does not loop when looped by playback', () => {
    const graph = singleClipGraph('skill', {
      loop: true,
      state: {
        path: 'Base.Skill',
        motionLoops: false,
        overlays: [{ clip: 'p', loop: false, speed: 1 }],
      },
    });
    expect(graph.root).toMatchObject({
      kind: 'stateMachine',
      entry: 'Base.Skill',
      states: { 'Base.Skill': { clip: 'skill', loop: false, speed: 1 } },
      transitions: [{ from: 'Base.Skill', to: 'Base.Skill', exitTime: 1, duration: 0 }],
    });
    expect(() => compileAnimGraph(graph)).not.toThrow();
  });

  it('lets a looping motion run on, and holds when playback does not loop', () => {
    const looping = singleClipGraph('idle', {
      loop: true,
      state: { path: 'Base.Idle', motionLoops: true },
    });
    expect(looping.root).toMatchObject({
      states: { 'Base.Idle': { loop: true } },
      transitions: [],
    });
    const held = singleClipGraph('idle', {
      loop: false,
      state: { path: 'Base.Idle', motionLoops: true },
    });
    expect(held.root).toMatchObject({ states: { 'Base.Idle': { loop: false } }, transitions: [] });
  });
});
