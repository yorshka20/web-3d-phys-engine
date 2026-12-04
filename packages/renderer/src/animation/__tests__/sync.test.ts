import { describe, expect, it } from 'vitest';
import { animatorHash } from '../../assets/clipParameters';
import type { GLTFAnimation } from '../../assets/GltfModel';
import type { AnimGraphDef } from '../graph';
import { AnimGraphInstance, compileAnimGraph } from '../program';
import { clipTimeAtPhase } from '../sync';

const PHASE = animatorHash('SG_TimeRef');

// A clip whose phase curve is keyed at `times` with `values`; no curve when `values` is absent
function clipOf(
  name: string,
  duration: number,
  times?: number[],
  values?: number[],
): GLTFAnimation {
  return {
    name,
    duration,
    channels: [],
    samplers: [],
    parameters: values
      ? [
          {
            name: 'SG_TimeRef',
            hash: PHASE,
            sampler: {
              input: Float32Array.from(times!),
              output: Float32Array.from(values),
              interpolation: 'LINEAR',
            },
          },
        ]
      : [],
    objects: { activation: [], blendShapes: [] },
  };
}

describe('animatorHash', () => {
  it('is Animator.StringToHash', () => {
    expect(animatorHash('WeaponHide')).toBe(2765131272);
    expect(animatorHash('AnimEmotionWeight')).toBe(3159867934);
  });
});

describe('clipTimeAtPhase', () => {
  // A cycle that spends its first half-second on the first quarter of its phase
  const eased = clipOf('eased', 1, [0, 0.5, 1], [0, 0.25, 1]);

  it('inverts the phase curve on its keys', () => {
    expect(clipTimeAtPhase(eased, PHASE, 0.25, true)).toBeCloseTo(0.5, 6);
    expect(clipTimeAtPhase(eased, PHASE, 0.5, true)).toBeCloseTo(0.5 + (0.25 / 0.75) * 0.5, 6);
    expect(clipTimeAtPhase(eased, PHASE, 1.5, true)).toBeCloseTo(0.5 + (0.25 / 0.75) * 0.5, 6);
    expect(clipTimeAtPhase(eased, PHASE, 1.5, false)).toBe(1);
  });

  it('takes the phase share of a clip without the curve', () => {
    expect(clipTimeAtPhase(clipOf('plain', 2), PHASE, 0.75, true)).toBeCloseTo(1.5, 6);
  });
});

describe('a synced blend', () => {
  const library = new Map(
    [
      clipOf('walk', 1, [0, 1], [0, 1]),
      clipOf('run', 0.5, [0, 0.5], [0, 1]),
      clipOf('idle', 2),
    ].map((c) => [c.name, c]),
  );
  const clips = (name: string) => library.get(name);
  const gait: AnimGraphDef = {
    name: 'gait',
    params: { speed: { type: 'float' } },
    root: {
      kind: 'stateMachine',
      entry: 'move',
      states: {
        move: {
          kind: 'blend1d',
          param: 'speed',
          sync: 'SG_TimeRef',
          children: [
            { at: 1, node: { kind: 'clip', clip: 'walk' } },
            { at: 3, node: { kind: 'clip', clip: 'run' } },
          ],
        },
        still: { kind: 'clip', clip: 'idle' },
      },
      transitions: [
        { from: 'move', to: 'still', when: [{ param: 'speed', op: '<', value: 0 }], duration: 0 },
      ],
    },
  };
  const phases = (instance: AnimGraphInstance) =>
    instance.evaluate(clips).map((c) => +(c.time / c.clip.duration).toFixed(6));

  it('plays its clips at one phase, at the pace of the weighted cycle length', () => {
    const instance = new AnimGraphInstance(compileAnimGraph(gait));
    instance.set('speed', 2);
    // Half walk, half run: a cycle is 0.75 s
    instance.advance(0.3, clips);
    expect(phases(instance)).toEqual([0.4, 0.4]);
  });

  it('keeps its phase when the weights move', () => {
    const instance = new AnimGraphInstance(compileAnimGraph(gait));
    instance.set('speed', 1);
    instance.advance(0.25, clips);
    expect(phases(instance)).toEqual([0.25]);
    // All run from here: 0.1 s more is 0.2 of its 0.5 s cycle, on top of the quarter played
    instance.set('speed', 3);
    instance.advance(0.1, clips);
    expect(phases(instance)).toEqual([0.45]);
  });

  it('rejects syncing anything but clips', () => {
    expect(() =>
      compileAnimGraph({
        name: 'nested',
        params: { speed: { type: 'float' } },
        root: {
          kind: 'blend1d',
          param: 'speed',
          sync: 'SG_TimeRef',
          children: [{ at: 0, node: gait.root }],
        },
      }),
    ).toThrow(/syncs children that are not clips/);
  });
});
