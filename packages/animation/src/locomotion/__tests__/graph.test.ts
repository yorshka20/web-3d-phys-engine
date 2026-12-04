import { describe, expect, it } from 'vitest';
import { compileAnimGraph } from '../../graph/program';
import { locomotionGraph, type LocomotionSet } from '../graph';

const SPEEDS = { walk: 1.5, run: 4, sprint: 6 };

const least: LocomotionSet = {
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

const full: LocomotionSet = {
  ...least,
  starts: {
    ...least.starts,
    walk: [
      { clip: 'walk_start_0', turn: 0 },
      { clip: 'walk_start_90', turn: Math.PI / 2 },
    ],
  },
  stops: { walk: ['walk_stop_l', 'walk_stop_r'], run: ['run_stop_l'], sprint: [] },
  turns: [
    { clip: 'turn_r_90', at: -Math.PI / 2 },
    { clip: 'turn_l_0', at: 0 },
    { clip: 'turn_l_90', at: Math.PI / 2 },
  ],
  pivots: { walk: { l: 'walk_pivot_l', r: 'walk_pivot_r' }, sprint: { l: 'sprint_pivot_l' } },
  jumps: {
    starts: { idle: { l: { clip: 'idle_jump_l', foot: 1 }, r: { clip: 'idle_jump_r', foot: -1 } } },
    falls: { l: 'fall_l', r: 'fall_r' },
    lands: {
      idle: { l: { clip: 'idle_land_l', foot: 1 } },
      run: { r: { clip: 'run_land_r', foot: -1 } },
    },
  },
};

const stateNames = (set: LocomotionSet) => {
  const { graph } = locomotionGraph('test', set, SPEEDS);
  if (graph.root.kind !== 'stateMachine') throw new Error('not a state machine');
  return Object.keys(graph.root.states);
};

describe('locomotionGraph', () => {
  it('builds a stand, the cycles, the starts and the stops from the least set', () => {
    const { graph, jumps, turns } = locomotionGraph('test', least, SPEEDS);
    expect(jumps).toBe(false);
    expect(turns).toBe(false);
    expect(stateNames(least).sort()).toEqual(
      ['idle', 'move', 'start_walk_0', 'start_run_0', 'start_sprint_0', 'stop_walk'].sort(),
    );
    expect(() => compileAnimGraph(graph)).not.toThrow();
  });

  it('adds the turns, pivots and jumps a set has, and compiles', () => {
    const { graph, jumps, turns } = locomotionGraph('test', full, SPEEDS);
    expect(jumps).toBe(true);
    expect(turns).toBe(true);
    expect(stateNames(full)).toEqual(
      expect.arrayContaining([
        'turn_a',
        'turn_b',
        'stop_run',
        'pivot_walk_l',
        'pivot_walk_r',
        'pivot_sprint_l',
        'jump_idle_l',
        'jump_idle_r',
        'fall_l',
        'fall_r',
        'land_idle_l',
        'land_run_r',
      ]),
    );
    expect(stateNames(full)).not.toContain('pivot_sprint_r');
    expect(() => compileAnimGraph(graph)).not.toThrow();
  });

  it('refuses a gait with no start, or a walk with no stop', () => {
    expect(() =>
      locomotionGraph('test', { ...least, starts: { ...least.starts, run: [] } }, SPEEDS),
    ).toThrow(/no run start/);
    expect(() =>
      locomotionGraph('test', { ...least, stops: { walk: [], run: [], sprint: [] } }, SPEEDS),
    ).toThrow(/no walk stop/);
  });
});
