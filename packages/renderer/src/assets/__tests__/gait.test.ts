import { NodeIO } from '@gltf-transform/core';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { convertGLTFAnimations } from '../gltfAnimations';
import { withGLTFCodecs } from '../gltfIO';
import { stanceSpeedOf } from '@animation/locomotion/gait';
import { takeoffTimeOf } from '@animation/locomotion/takeoff';
import { measureLocomotion } from '@animation/locomotion/measure';
import type { AnimationClip } from '@animation/clip/types';

// The girl body type's in-place gait cycles and jump starts (machine-local assets)
const clips = resolve(__dirname, '../../../../web-client/assets/hgrp/_common/girl/clips');
const file = (name: string) => resolve(clips, `A_actor_girl_${name}.glb`);
const names = [
  'idle_loop',
  'walk_loop',
  'run_loop',
  'sprint_loop',
  'idle_jump_start_l',
  'run_jump_start_l',
  'sprint_jump_start_r',
];
const present = names.every((name) => existsSync(file(name)));

async function load(name: string) {
  const io = await withGLTFCodecs(new NodeIO());
  const doc = await io.read(file(name));
  const unbound = () => undefined;
  const [clip] = convertGLTFAnimations(doc.getRoot().listAnimations(), unbound, unbound).animations;
  return clip;
}

describe.skipIf(!present)('stanceSpeedOf', () => {
  it('reads the ground speed off the planted feet of the in-place gait cycles', async () => {
    const speed = async (name: string) => stanceSpeedOf(await load(name));
    expect(await speed('idle_loop')).toBeCloseTo(0, 2);
    expect(await speed('walk_loop')).toBeCloseTo(1.52, 1);
    expect(await speed('run_loop')).toBeCloseTo(5.04, 1);
    expect(await speed('sprint_loop')).toBeCloseTo(7.07, 1);
  });
});

describe.skipIf(!present)('takeoffTimeOf', () => {
  it('finds where the jump starts lift the last foot', async () => {
    const takeoff = async (name: string) => takeoffTimeOf(await load(name));
    expect(await takeoff('idle_jump_start_l')).toBeCloseTo(0.13, 1);
    expect(await takeoff('run_jump_start_l')).toBeCloseTo(0.13, 1);
    expect(await takeoff('sprint_jump_start_r')).toBeCloseTo(0.15, 1);
  });
});

describe.skipIf(!present)('measureLocomotion', () => {
  it('scales the cycles’ speeds and takes the median takeoff of the jump starts', async () => {
    const loaded = new Map<string, AnimationClip>();
    for (const name of names) loaded.set(name, await load(name));
    const footed = (clip: string) => ({ clip, foot: undefined });
    const { gaitSpeeds, jumpDelay } = measureLocomotion(
      {
        idle: 'idle_loop',
        cycles: { walk: 'walk_loop', run: 'run_loop', sprint: 'sprint_loop' },
        starts: { walk: [], run: [], sprint: [] },
        stops: { walk: [], run: [], sprint: [] },
        turns: [],
        pivots: {},
        jumps: {
          starts: {
            idle: { l: footed('idle_jump_start_l') },
            run: { l: footed('run_jump_start_l') },
            sprint: { r: footed('sprint_jump_start_r') },
          },
          falls: {},
          lands: {},
        },
      },
      (name) => loaded.get(name)!,
      2,
    );
    expect(gaitSpeeds.walk).toBeCloseTo(2 * 1.52, 1);
    expect(gaitSpeeds.sprint).toBeCloseTo(2 * 7.07, 1);
    expect(jumpDelay).toBeCloseTo(0.13, 1);
  });
});
