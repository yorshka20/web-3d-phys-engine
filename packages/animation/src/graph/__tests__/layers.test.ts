import { describe, expect, it } from 'vitest';
import { animatorHash } from '../../clip/parameters';
import type { AnimationClip, AnimationSampler } from '../../clip/types';
import type { AnimGraphDef } from '../graph';
import { AnimGraphInstance, compileAnimGraph } from '../program';

const linear = (input: number[], output: number[]): AnimationSampler => ({
  input: Float32Array.from(input),
  output: Float32Array.from(output),
  interpolation: 'LINEAR',
});

function clipOf(name: string, duration: number, curves: Record<string, number[]> = {}) {
  return {
    name,
    duration,
    channels: [],
    samplers: [],
    parameters: Object.entries(curves).map(([curve, [from, to]]) => ({
      hash: animatorHash(curve),
      sampler: linear([0, duration], [from, to]),
    })),
    objects: { activation: [], blendShapes: [] },
    events: [],
  } satisfies AnimationClip;
}

// A 2 s cycle whose phase runs 0 → 1 and that suppresses the layer by 0.25; a start that
// suppresses it fully; and two 0.5 s additive clips
const library = new Map(
  [
    clipOf('cycle', 2, { SG_TimeRef: [0, 1], Suppress: [0.25, 0.25] }),
    clipOf('start', 1, { Suppress: [1, 1] }),
    clipOf('stand', 4),
    clipOf('cycleAdd', 0.5),
    clipOf('standAdd', 3),
  ].map((clip) => [clip.name, clip]),
);
const clips = (name: string) => library.get(name);

const graph: AnimGraphDef = {
  name: 'layered',
  params: { moving: { type: 'bool' } },
  root: {
    kind: 'stateMachine',
    entry: 'stand',
    states: {
      stand: { kind: 'clip', clip: 'stand' },
      start: { kind: 'clip', clip: 'start', loop: false },
      cycle: { kind: 'clip', clip: 'cycle' },
    },
    transitions: [
      {
        from: 'stand',
        to: 'start',
        when: [{ param: 'moving', op: '==', value: true }],
        duration: 0,
      },
      { from: 'start', to: 'cycle', exitTime: 1, duration: 0 },
    ],
  },
  layers: [
    {
      name: 'manner',
      blending: 'additive',
      weight: { curve: 'Suppress', scale: -1, offset: 1 },
      root: {
        kind: 'stateMachine',
        entry: 'stand',
        states: {
          stand: { kind: 'clip', clip: 'standAdd' },
          move: { kind: 'clip', clip: 'cycleAdd', phase: 'SG_TimeRef' },
        },
        transitions: [
          {
            from: 'stand',
            to: 'move',
            when: [{ param: 'moving', op: '==', value: true }],
            duration: 0.5,
          },
        ],
      },
    },
  ],
};

function layer(instance: AnimGraphInstance) {
  instance.evaluate(clips);
  const [sample] = instance.layers(clips);
  return {
    weight: +sample.weight.toFixed(6),
    clips: sample.contributions.map((c) => ({
      clip: c.clip.name,
      weight: +c.weight.toFixed(6),
      time: +c.time.toFixed(6),
    })),
  };
}

describe('AnimGraphInstance layers', () => {
  it('plays a layer on the graph parameters, its weight off a curve of the root pose', () => {
    const instance = new AnimGraphInstance(compileAnimGraph(graph));
    instance.advance(1, clips);
    expect(layer(instance)).toEqual({
      weight: 1,
      clips: [{ clip: 'standAdd', weight: 1, time: 1 }],
    });

    instance.set('moving', true);
    instance.advance(0.25, clips);
    // The start suppresses the layer, whatever the layer plays
    expect(layer(instance).weight).toBe(0);
    expect(layer(instance).clips).toEqual([]);
  });

  it("follows the root's phase curve where the root's clip carries it", () => {
    const instance = new AnimGraphInstance(compileAnimGraph(graph));
    instance.set('moving', true);
    instance.advance(0.1, clips);
    instance.advance(1, clips);
    // The cycle just entered, at phase 0; the layer has faded wholly into `move`
    const sample = layer(instance);
    expect(sample.weight).toBe(0.75);
    expect(sample.clips).toEqual([{ clip: 'cycleAdd', weight: 1, time: 0 }]);

    // 1.5 s into the 2 s cycle: phase 0.75, so 0.75 of the additive clip's own length
    instance.advance(1.5, clips);
    expect(layer(instance).clips).toEqual([{ clip: 'cycleAdd', weight: 1, time: 0.375 }]);
  });

  it('rejects a phase-following clip outside a layer', () => {
    expect(() =>
      compileAnimGraph({ name: 'bad', root: { kind: 'clip', clip: 'cycle', phase: 'SG_TimeRef' } }),
    ).toThrow(/outside a layer/);
  });
});
