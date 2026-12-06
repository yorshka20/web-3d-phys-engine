import { describe, expect, it } from 'vitest';
import type { AnimationClip } from '../../clip/types';
import type { AnimGraphDef } from '../graph';
import { AnimGraphInstance, compileAnimGraph, type AnimContribution } from '../program';

function clipOf(name: string, duration: number): AnimationClip {
  return {
    name,
    duration,
    channels: [],
    samplers: [],
    parameters: [],
    objects: { activation: [], blendShapes: [] },
    events: [],
  };
}

const library = new Map(
  [clipOf('enter', 2), clipOf('idle', 4), clipOf('walk', 1), clipOf('run', 0.5)].map((c) => [
    c.name,
    c,
  ]),
);
const clips = (name: string) => library.get(name);

function summary(contributions: readonly AnimContribution[]) {
  return contributions.map((c) => ({
    clip: c.clip.name,
    state: c.state,
    weight: +c.weight.toFixed(6),
    time: +c.time.toFixed(6),
  }));
}

// enter (2 s, one-shot) hands over to a looping idle at 90 %, crossfading 0.25 of enter's length
const entrance: AnimGraphDef = {
  name: 'entrance',
  params: { speed: { type: 'float' }, jump: { type: 'trigger' }, moving: { type: 'bool' } },
  root: {
    kind: 'stateMachine',
    entry: 'enter',
    states: {
      enter: { kind: 'clip', clip: 'enter', loop: false },
      idle: { kind: 'clip', clip: 'idle' },
      move: {
        kind: 'blend1d',
        param: 'speed',
        children: [
          { at: 1, node: { kind: 'clip', clip: 'walk' } },
          { at: 3, node: { kind: 'clip', clip: 'run' } },
        ],
      },
    },
    transitions: [
      { from: 'enter', to: 'idle', exitTime: 0.9, duration: 0.25, relative: true, offset: 0.5 },
      {
        from: 'idle',
        to: 'move',
        when: [{ param: 'moving', op: '==', value: true }],
        duration: 0.2,
      },
      { from: '*', to: 'enter', when: [{ trigger: 'jump' }], duration: 0 },
    ],
  },
};

describe('AnimGraphInstance', () => {
  it('plays a lone clip on the graph clock, wrapped when looping and held when not', () => {
    const looping = new AnimGraphInstance(
      compileAnimGraph({ name: 'one', root: { kind: 'clip', clip: 'walk', speed: 2 } }),
    );
    looping.advance(0.8, clips);
    expect(summary(looping.evaluate(clips))).toEqual([
      { clip: 'walk', state: undefined, weight: 1, time: 0.6 },
    ]);
    expect(looping.current(clips)).toMatchObject({ clip: library.get('walk'), state: undefined });
    expect(looping.current(clips)!.elapsed).toBeCloseTo(0.8, 9);

    const held = new AnimGraphInstance(
      compileAnimGraph({ name: 'one', root: { kind: 'clip', clip: 'enter', loop: false } }),
    );
    held.advance(5, clips);
    expect(held.evaluate(clips)[0].time).toBe(2);
    held.seek(0.5);
    expect(held.evaluate(clips)[0].time).toBe(0.5);
  });

  it('takes an exit-time transition, carrying the time past the exit point into the target', () => {
    const graph = new AnimGraphInstance(compileAnimGraph(entrance));
    graph.advance(1.7, clips);
    expect(graph.state).toBe('enter');
    // 1.85 s is 0.05 s past enter's exit point (0.9 × 2 s)
    graph.advance(0.15, clips);
    expect(graph.state).toBe('idle');
    // Crossfade 0.25 × 2 s = 0.5 s, 0.05 s in; idle enters at 0.5 × 4 s plus the overshoot
    expect(summary(graph.evaluate(clips))).toEqual([
      { clip: 'enter', state: 'enter', weight: 0.9, time: 1.85 },
      { clip: 'idle', state: 'idle', weight: 0.1, time: 2.05 },
    ]);
    // The state entered plays from the crossfade's start, though the one it leaves still weighs more
    expect(graph.current(clips)).toMatchObject({
      state: 'idle',
      clip: library.get('idle'),
      loop: true,
    });
    graph.advance(0.5, clips);
    expect(summary(graph.evaluate(clips))).toEqual([
      { clip: 'idle', state: 'idle', weight: 1, time: 2.55 },
    ]);
  });

  it('blends a state’s children by a parameter and enters it on a condition', () => {
    const graph = new AnimGraphInstance(compileAnimGraph(entrance));
    graph.enter('idle');
    graph.set('speed', 2.5);
    graph.advance(0.1, clips);
    expect(graph.state).toBe('idle');
    graph.set('moving', true);
    graph.advance(0.1, clips);
    expect(graph.state).toBe('move');
    graph.advance(0.2, clips);
    // walk and run share the state's clock, 0.2 s since it was entered
    expect(summary(graph.evaluate(clips))).toEqual([
      { clip: 'walk', state: 'move', weight: 0.25, time: 0.2 },
      { clip: 'run', state: 'move', weight: 0.75, time: 0.2 },
    ]);
    expect(graph.current(clips)?.clip.name).toBe('run');
  });

  it('consumes a trigger when a transition takes it and drops it at the end of the frame', () => {
    const graph = new AnimGraphInstance(compileAnimGraph(entrance));
    graph.enter('idle');
    graph.trigger('jump');
    graph.advance(0.1, clips);
    expect(graph.state).toBe('enter');
    expect(graph.params[graph.program.params.get('jump')!.index]).toBe(0);

    // In a state no transition of the trigger leaves from, the trigger does not wait
    const blocked = new AnimGraphInstance(
      compileAnimGraph({
        ...entrance,
        root: {
          ...(entrance.root as Extract<AnimGraphDef['root'], { kind: 'stateMachine' }>),
          transitions: [{ from: 'idle', to: 'enter', when: [{ trigger: 'jump' }], duration: 0 }],
        },
      }),
    );
    blocked.trigger('jump');
    blocked.advance(0.1, clips);
    blocked.enter('idle');
    blocked.advance(0.1, clips);
    expect(blocked.state).toBe('idle');
  });

  it('re-enters a state through a self transition, restarting its clock', () => {
    const graph = new AnimGraphInstance(
      compileAnimGraph({
        name: 'loop a one-shot',
        root: {
          kind: 'stateMachine',
          entry: 'enter',
          states: { enter: { kind: 'clip', clip: 'enter', loop: false } },
          transitions: [{ from: 'enter', to: 'enter', exitTime: 1, duration: 0 }],
        },
      }),
    );
    graph.advance(1.9, clips);
    graph.advance(0.3, clips);
    const [only] = graph.evaluate(clips);
    expect(only.elapsed).toBeCloseTo(0.2, 9);
    expect(only.time).toBeCloseTo(0.2, 9);
  });

  it('freezes the blend a transition reached when another interrupts it', () => {
    const graph = new AnimGraphInstance(
      compileAnimGraph({
        ...entrance,
        root: {
          ...(entrance.root as Extract<AnimGraphDef['root'], { kind: 'stateMachine' }>),
          transitions: [
            { from: 'enter', to: 'idle', when: [{ trigger: 'jump' }], duration: 1 },
            { from: 'idle', to: 'enter', when: [{ trigger: 'jump' }], duration: 1 },
          ],
        },
      }),
    );
    graph.advance(0.5, clips);
    graph.trigger('jump');
    graph.advance(0.1, clips); // enter → idle starts at enter 0.6 s
    graph.advance(0.4, clips); // 40 % in: enter 1.0 s × 0.6, idle 0.4 s × 0.4
    graph.trigger('jump');
    graph.advance(0, clips); // idle → enter interrupts, freezing that blend
    graph.advance(0.5, clips);
    expect(summary(graph.evaluate(clips))).toEqual([
      { clip: 'enter', state: 'enter', weight: 0.3, time: 1 },
      { clip: 'idle', state: 'idle', weight: 0.2, time: 0.4 },
      { clip: 'enter', state: 'enter', weight: 0.5, time: 0.5 },
    ]);
  });

  it('cuts on an inertial transition and asks the pose to inertialize, once', () => {
    const graph = new AnimGraphInstance(
      compileAnimGraph({
        ...entrance,
        root: {
          ...(entrance.root as Extract<AnimGraphDef['root'], { kind: 'stateMachine' }>),
          transitions: [
            {
              from: 'enter',
              to: 'idle',
              when: [{ trigger: 'jump' }],
              duration: 0.3,
              inertial: true,
            },
          ],
        },
      }),
    );
    graph.advance(0.5, clips);
    expect(graph.takeInertialization()).toBeUndefined();
    graph.trigger('jump');
    graph.advance(0.1, clips);
    expect(summary(graph.evaluate(clips))).toEqual([
      { clip: 'idle', state: 'idle', weight: 1, time: 0 },
    ]);
    expect(graph.machine?.fading).toBeUndefined();
    expect(graph.takeInertialization()).toBe(0.3);
    expect(graph.takeInertialization()).toBeUndefined();
    graph.seek(1);
    expect(graph.takeInertialization()).toBe(0);
  });

  it('reports where each clip played from over the last advance', () => {
    const graph = new AnimGraphInstance(compileAnimGraph(entrance));
    graph.advance(1.7, clips);
    expect(graph.evaluate(clips)[0]).toMatchObject({ previous: 0, time: 1.7 });
    // Into idle 0.05 s past the exit point: idle played from its offset, not from its start
    graph.advance(0.15, clips);
    const [enter, idle] = graph.evaluate(clips);
    expect(enter.previous).toBeCloseTo(1.7, 9);
    expect(idle.previous).toBeCloseTo(2, 9);
    expect(idle.time).toBeCloseTo(2.05, 9);
    // A loop reports a span across its end as a time smaller than where it played from
    graph.advance(2.2, clips);
    const [wrapped] = graph.evaluate(clips);
    expect(wrapped.previous).toBeCloseTo(2.05, 9);
    expect(wrapped.time).toBeCloseTo(0.25, 9);
    // A seek moves nothing
    graph.seek(1);
    const [sought] = graph.evaluate(clips);
    expect(sought.previous).toBe(sought.time);
  });

  it('waits for a clip to attach: it contributes nothing and nothing enters its state', () => {
    let attached = false;
    const late = (name: string) => (name === 'idle' && !attached ? undefined : clips(name));
    const graph = new AnimGraphInstance(compileAnimGraph(entrance));
    graph.advance(1.9, late);
    expect(graph.state).toBe('enter');
    attached = true;
    graph.advance(0.01, late);
    expect(graph.state).toBe('idle');
    // 0.01 s into a 0.5 s crossfade, and idle detached again: enter alone, at its share
    expect(summary(graph.evaluate((name) => (name === 'idle' ? undefined : clips(name))))).toEqual([
      { clip: 'enter', state: 'enter', weight: 0.98, time: 1.91 },
    ]);
  });
});

describe('an empty state', () => {
  // A one-shot that falls back to a state with no motion, as a prop's Animator rests between
  // its moves
  const prop: AnimGraphDef = {
    name: 'prop',
    params: { go: { type: 'trigger' } },
    root: {
      kind: 'stateMachine',
      entry: 'rest',
      states: {
        rest: { kind: 'empty' },
        move: { kind: 'clip', clip: 'enter', loop: false },
      },
      transitions: [
        { from: '*', to: 'move', when: [{ trigger: 'go' }], duration: 0 },
        { from: 'move', to: 'rest', exitTime: 1, duration: 0.5 },
      ],
    },
  };

  it('is entered at its exit time and adds nothing to the pose', () => {
    const graph = new AnimGraphInstance(compileAnimGraph(prop));
    expect(graph.evaluate(clips)).toEqual([]);
    graph.trigger('go');
    graph.advance(0.1, clips);
    expect(graph.state).toBe('move');
    graph.advance(2, clips);
    expect(graph.state).toBe('rest');
    // A quarter into the fade the clip keeps three quarters; the rest is the bind pose
    graph.advance(0.125, clips);
    expect(summary(graph.evaluate(clips))).toEqual([
      { clip: 'enter', state: 'move', weight: 0.75, time: 2 },
    ]);
    expect(graph.current(clips)).toBeUndefined();
  });

  it('measures no time a transition out of it could wait for', () => {
    expect(() =>
      compileAnimGraph({
        ...prop,
        root: {
          ...prop.root,
          transitions: [{ from: 'rest', to: 'move', exitTime: 1, duration: 0 }],
        } as AnimGraphDef['root'],
      }),
    ).toThrow(/a state that plays nothing/);
  });

  it('leaves it at once on a relative crossfade of no length', () => {
    const graph = new AnimGraphInstance(
      compileAnimGraph({
        ...prop,
        root: {
          ...prop.root,
          transitions: [
            { from: 'rest', to: 'move', when: [{ trigger: 'go' }], duration: 0, relative: true },
          ],
        } as AnimGraphDef['root'],
      }),
    );
    graph.trigger('go');
    graph.advance(0.1, clips);
    expect(graph.state).toBe('move');
  });
});

describe('compileAnimGraph', () => {
  const machine = (transitions: unknown[], states: Record<string, unknown> = {}) =>
    ({
      name: 'bad',
      params: { speed: { type: 'float' }, go: { type: 'trigger' } },
      root: {
        kind: 'stateMachine',
        entry: 'a',
        states: { a: { kind: 'clip', clip: 'idle' }, ...states },
        transitions,
      },
    }) as AnimGraphDef;

  it('rejects names it cannot resolve and transitions that could never fire', () => {
    expect(() =>
      compileAnimGraph(machine([{ from: 'a', to: 'b', exitTime: 1, duration: 0 }])),
    ).toThrow(/target b is not a state/);
    expect(() => compileAnimGraph(machine([{ from: 'a', to: 'a', duration: 0 }]))).toThrow(
      /neither a condition nor an exit time/,
    );
    expect(() =>
      compileAnimGraph(
        machine([{ from: 'a', to: 'a', when: [{ trigger: 'speed' }], duration: 0 }]),
      ),
    ).toThrow(/float parameter speed as trigger/);
    expect(() =>
      compileAnimGraph(
        machine([
          { from: 'a', to: 'a', when: [{ param: 'lean', op: '>', value: 0 }], duration: 0 },
        ]),
      ),
    ).toThrow(/parameter lean, which is not declared/);
  });

  it('rejects a state machine inside a state and an unordered blend', () => {
    expect(() =>
      compileAnimGraph(
        machine([], {
          b: {
            kind: 'stateMachine',
            entry: 'c',
            states: { c: { kind: 'clip', clip: 'idle' } },
            transitions: [],
          },
        }),
      ),
    ).toThrow(/state machine inside a state/);
    expect(() =>
      compileAnimGraph(
        machine([], {
          b: {
            kind: 'blend1d',
            param: 'speed',
            children: [
              { at: 2, node: { kind: 'clip', clip: 'walk' } },
              { at: 1, node: { kind: 'clip', clip: 'run' } },
            ],
          },
        }),
      ),
    ).toThrow(/ascending/);
  });
});
