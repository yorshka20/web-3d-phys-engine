import { NodeIO } from '@gltf-transform/core';
import { quat, vec3 } from 'gl-matrix';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { AnimationClip } from '@animation/clip/types';
import type { GLTFModel } from '../GltfModel';
import { convertGLTFAnimations } from '../gltfAnimations';
import { withGLTFCodecs } from '../gltfIO';
import { AnimGraphInstance, compileAnimGraph } from '@animation/graph/program';
import { rootMotionOf } from '@animation/locomotion/rootMotion';

// The girl body type's clips (machine-local assets)
const folder = resolve(__dirname, '../../../../web-client/assets/hgrp/_common/girl/clips');
const file = (name: string) => resolve(folder, `A_actor_girl_${name}.glb`);
const names = ['walk_loop', 'run_stop_l', 'idle_turn_l_90'];
const present = names.every((name) => existsSync(file(name)));

// rootMotionOf reads only the Avatar's human scale off the model
const model = { humanoid: { rig: { scale: 1 } } } as unknown as GLTFModel;

async function load(name: string): Promise<AnimationClip> {
  const io = await withGLTFCodecs(new NodeIO());
  const doc = await io.read(file(name));
  const unbound = () => undefined;
  return convertGLTFAnimations(doc.getRoot().listAnimations(), unbound, unbound).animations[0];
}

// Plays the clip at 60 fps for `seconds`, composing each frame's motion onto where it started
async function travel(name: string, seconds: number, loop: boolean) {
  const clip = await load(name);
  const graph = new AnimGraphInstance(
    compileAnimGraph({ name, root: { kind: 'clip', clip: clip.name, loop } }),
  );
  const clips = (wanted: string) => (wanted === clip.name ? clip : undefined);
  const at = { translation: vec3.create(), rotation: quat.create() };
  const step = { translation: vec3.create(), rotation: quat.create() };
  for (let frame = 0; frame < Math.round(seconds * 60); frame++) {
    graph.advance(1 / 60, clips);
    rootMotionOf(model, graph.evaluate(clips), step);
    vec3.transformQuat(step.translation, step.translation, at.rotation);
    vec3.add(at.translation, at.translation, step.translation);
    quat.multiply(at.rotation, at.rotation, step.rotation);
  }
  const yaw = (2 * Math.atan2(at.rotation[1], at.rotation[3]) * 180) / Math.PI;
  return { translation: at.translation, yaw, duration: clip.duration };
}

describe.skipIf(!present)('rootMotionOf', () => {
  it('leaves an in-place cycle where it is, across its loops', async () => {
    const { translation, yaw } = await travel('walk_loop', 3, true);
    expect(vec3.length(translation)).toBeLessThan(1e-3);
    expect(yaw).toBeCloseTo(0, 1);
  });

  it('carries a stop forward by its braking distance, in the model’s space', async () => {
    const { translation, yaw } = await travel('run_stop_l', 2, false);
    expect(translation[2]).toBeCloseTo(0.867, 2);
    expect(Math.abs(translation[0])).toBeLessThan(1e-3);
    expect(yaw).toBeCloseTo(0, 1);
  });

  it('turns left as a left turn in the model’s right-handed space', async () => {
    // Facing +Z with +Y up, the character's left is +X: a left turn is +90° about +Y
    const { translation, yaw } = await travel('idle_turn_l_90', 3, false);
    expect(yaw).toBeCloseTo(90, 0);
    expect(vec3.length(translation)).toBeLessThan(1e-2);
  });
});
