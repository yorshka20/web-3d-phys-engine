import { NodeIO } from '@gltf-transform/core';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { convertGLTFAnimations } from '../../assets/gltfAnimations';
import { withGLTFCodecs } from '../../assets/gltfIO';
import { stanceSpeedOf } from '../gait';

// The girl body type's in-place gait cycles (machine-local assets)
const clips = resolve(__dirname, '../../../../web-client/assets/hgrp/_common/girl/clips');
const file = (name: string) => resolve(clips, `A_actor_girl_${name}.glb`);
const names = ['idle_loop', 'walk_loop', 'run_loop', 'sprint_loop'];
const present = names.every((name) => existsSync(file(name)));

describe.skipIf(!present)('stanceSpeedOf', () => {
  it('reads the ground speed off the planted feet of the in-place gait cycles', async () => {
    const io = await withGLTFCodecs(new NodeIO());
    const speed = async (name: string) => {
      const doc = await io.read(file(name));
      const unbound = () => undefined;
      const [clip] = convertGLTFAnimations(
        doc.getRoot().listAnimations(),
        unbound,
        unbound,
      ).animations;
      return stanceSpeedOf(clip);
    };
    expect(await speed('idle_loop')).toBeCloseTo(0, 2);
    expect(await speed('walk_loop')).toBeCloseTo(1.52, 1);
    expect(await speed('run_loop')).toBeCloseTo(5.04, 1);
    expect(await speed('sprint_loop')).toBeCloseTo(7.07, 1);
  });
});
