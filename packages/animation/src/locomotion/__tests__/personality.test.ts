import { describe, expect, it } from 'vitest';
import { compileAnimGraph } from '../../graph/program';
import { locomotionGraph, type LocomotionSet } from '../graph';

const SPEEDS = { walk: 1.5, run: 4, sprint: 6 };

const set: LocomotionSet = {
  idle: 'idle',
  cycles: { walk: 'walk', run: 'run', sprint: 'sprint' },
  starts: {
    walk: [{ clip: 'walk_start', turn: 0 }],
    run: [{ clip: 'run_start', turn: 0 }],
    sprint: [{ clip: 'sprint_start', turn: 0 }],
  },
  stops: { walk: ['walk_stop'], run: [], sprint: [] },
  turns: [],
  pivots: {},
  jumps: { starts: {}, falls: {}, lands: {} },
};

describe('locomotionGraph personality', () => {
  it('has no layer without personality clips', () => {
    expect(locomotionGraph('test', set, SPEEDS).graph.layers).toEqual([]);
  });

  it('adds the personality clips by gait, the cycles in step with the root', () => {
    const { graph } = locomotionGraph(
      'test',
      { ...set, personality: { idle: 'idle_add', run: 'run_add' } },
      SPEEDS,
    );
    expect(graph.layers).toHaveLength(1);
    const [layer] = graph.layers!;
    expect(layer).toMatchObject({
      blending: 'additive',
      weight: { curve: 'LoopBodyAddWeight', scale: -1, offset: 1 },
    });
    if (layer.root.kind !== 'stateMachine') throw new Error('not a state machine');
    expect(layer.root.entry).toBe('idle');
    expect(layer.root.states).toEqual({
      idle: { kind: 'clip', clip: 'idle_add' },
      run: { kind: 'clip', clip: 'run_add', phase: 'SG_TimeRef' },
    });
    expect(() => compileAnimGraph(graph)).not.toThrow();
  });
});
