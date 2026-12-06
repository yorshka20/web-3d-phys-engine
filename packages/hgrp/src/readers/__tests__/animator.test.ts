import { compileAnimGraph } from '@animation/graph/program';
import { describe, expect, it } from 'vitest';
import type { HGRPAnimatorFile } from '../../formats/animator';
import type { HGRPModelAnimator } from '../../formats/world';
import {
  animatorGraph,
  animatorParamWrite,
  characterInfoController,
  hgrpAnimatorStates,
  modelController,
} from '../animator';

const CHARACTER: HGRPAnimatorFile = {
  schemaVersion: 1,
  entry: 'Base.Enter',
  parameters: [],
  states: [
    {
      path: 'Base.Enter',
      clip: 'enter',
      loop: false,
      speed: 1,
      next: { state: 'Base.Idle', exitTime: 0.9, duration: 0.1, fixedDuration: false, offset: 0 },
      props: [
        { mount: 'book', clip: 'props/book/open', loop: false, speed: 1 },
        { mount: 'pen', clip: null, loop: false, speed: 1 },
      ],
    },
    { path: 'Base.Idle', clip: 'idle', loop: true, speed: 0.5, props: [] },
  ],
};

const WEAPON: HGRPModelAnimator = {
  entry: 'Base.Hidden',
  parameters: [
    { name: 'Summon', hash: 1, type: 'Trigger', default: false },
    { name: 'Riding', hash: 2, type: 'Bool', default: false },
    { name: 'Speed', hash: 3, type: 'Float', default: 0 },
  ],
  states: [
    { path: 'Base.Hidden', clip: null, clipName: null, loop: false, speed: 1 },
    { path: 'Base.Run', clip: 'clips/run.glb', clipName: 'run', loop: true, speed: 1 },
  ],
  transitions: [
    {
      from: '*',
      to: 'Base.Run',
      conditions: [
        { mode: 'If', parameter: 'Summon', threshold: 0 },
        { mode: 'If', parameter: 'Riding', threshold: 0 },
        { mode: 'Greater', parameter: 'Speed', threshold: 0.5 },
      ],
      duration: 0.25,
      fixedDuration: true,
      offset: 0,
    },
    {
      from: 'Base.Run',
      to: 'Base.Gone',
      conditions: [],
      exitTime: 1,
      duration: 0,
      fixedDuration: true,
      offset: 0,
    },
  ],
};

describe('animatorGraph', () => {
  it('reads the Character Info controller with its props over each state', () => {
    const graph = animatorGraph(characterInfoController(CHARACTER)!);
    expect(graph.root).toMatchObject({
      kind: 'stateMachine',
      entry: 'Base.Enter',
      states: {
        'Base.Enter': {
          kind: 'clip',
          clip: 'enter',
          loop: false,
          overlays: [{ clip: 'props/book/open', loop: false, speed: 1 }],
        },
        'Base.Idle': { kind: 'clip', clip: 'idle', loop: true, speed: 0.5 },
      },
      transitions: [
        { from: 'Base.Enter', to: 'Base.Idle', exitTime: 0.9, duration: 0.1, relative: true },
      ],
    });
    expect(() => compileAnimGraph(graph)).not.toThrow();
  });

  it('has no controller without an entry state', () => {
    expect(characterInfoController({ ...CHARACTER, entry: null })).toBeUndefined();
  });

  it('reads parameters, conditions and AnyState, and drops a transition to a missing state', () => {
    const graph = animatorGraph(modelController('horse', WEAPON));
    expect(graph.params).toEqual({
      Summon: { type: 'trigger' },
      Riding: { type: 'bool', default: false },
      Speed: { type: 'float', default: 0 },
    });
    expect(graph.root).toMatchObject({
      states: { 'Base.Hidden': { kind: 'empty' }, 'Base.Run': { clip: 'run' } },
      transitions: [
        {
          from: '*',
          to: 'Base.Run',
          when: [
            { trigger: 'Summon' },
            { param: 'Riding', op: '==', value: true },
            { param: 'Speed', op: '>', value: 0.5 },
          ],
          relative: false,
        },
      ],
    });
    expect(() => compileAnimGraph(graph)).not.toThrow();
  });

  it('lists the states that play each clip', () => {
    const byClip = hgrpAnimatorStates(CHARACTER);
    expect(byClip.get('enter')).toEqual([
      {
        path: 'Base.Enter',
        clip: 'enter',
        loop: false,
        speed: 1,
        layers: [{ clip: 'props/book/open', loop: false, speed: 1 }],
        exit: { state: 'Base.Idle', exitTime: 0.9, duration: 0.1, fixedDuration: false, offset: 0 },
      },
    ]);
  });
});

describe('animatorParamWrite', () => {
  const animator: HGRPModelAnimator = {
    entry: 'Base.Idle',
    parameters: [
      { name: 'tCombo', hash: 1, type: 'Trigger', default: false },
      { name: 'bRide', hash: 2, type: 'Bool', default: false },
    ],
    states: [],
    transitions: [],
  } as unknown as HGRPModelAnimator;
  const warnings: string[] = [];
  const warn = (message: string) => void warnings.push(message);

  it('raises a Trigger parameter a skill writes true, whatever the written type', () => {
    expect(animatorParamWrite(animator, { hash: 1, type: 'Bool', value: true }, warn)).toEqual({
      kind: 'trigger',
      param: 'tCombo',
    });
    expect(animatorParamWrite(animator, { hash: 1, type: 'Bool', value: false }, warn)).toBe(
      undefined,
    );
  });

  it('sets any other parameter, and leaves out one the controller lacks', () => {
    expect(animatorParamWrite(animator, { hash: 2, type: 'Bool', value: true }, warn)).toEqual({
      kind: 'set',
      param: 'bRide',
      value: true,
    });
    expect(animatorParamWrite(animator, { hash: 3, type: 'Int', value: 1 }, warn)).toBe(undefined);
    expect(warnings).toHaveLength(1);
  });
});
