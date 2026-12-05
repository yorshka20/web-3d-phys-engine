import { NodeIO } from '@gltf-transform/core';
import { mat4, quat, vec3 } from 'gl-matrix';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { bindPoseOf, ClipPoseSampler, clipTimeAt, sampleClipPose } from '@animation/clip/pose';
import type { AnimationClip } from '@animation/clip/types';
import type { GLTFModel } from '../GltfModel';
import { attachGLTFClips, extractGLTFRig } from '../gltfAnimations';
import { nodePaths } from '@animation/rig';
import { withGLTFCodecs } from '../gltfIO';
import { attachHumanoidRig } from '@animation/humanoid/binding';

// Every node's model-space matrix, composed down from the scene roots the way
// SkeletonPoseSystem composes a live pose
function composeAll(model: GLTFModel, clip: AnimationClip, time: number): Float32Array {
  const nodes = model.nodes!;
  const bind = bindPoseOf(model);
  const pose = {
    translations: Float32Array.from(bind.translations),
    rotations: Float32Array.from(bind.rotations),
    scales: Float32Array.from(bind.scales),
  };
  sampleClipPose(model, clip, time, pose);
  const worlds = new Float32Array(nodes.length * 16);
  const local = mat4.create();
  const stack: [number, number][] = model.roots!.map((root) => [root, -1]);
  while (stack.length > 0) {
    const [index, parent] = stack.pop()!;
    mat4.fromRotationTranslationScale(
      local,
      pose.rotations.subarray(index * 4, index * 4 + 4) as unknown as quat,
      pose.translations.subarray(index * 3, index * 3 + 3) as unknown as vec3,
      pose.scales.subarray(index * 3, index * 3 + 3) as unknown as vec3,
    );
    const world = worlds.subarray(index * 16, index * 16 + 16) as unknown as mat4;
    if (parent < 0) mat4.copy(world, local);
    else mat4.multiply(world, worlds.subarray(parent * 16, parent * 16 + 16) as never, local);
    for (const child of nodes[index].children) stack.push([child, index]);
  }
  return worlds;
}

function expectMatrixClose(actual: ArrayLike<number>, expected: ArrayLike<number>) {
  for (let i = 0; i < 16; i++) expect(actual[i]).toBeCloseTo(expected[i], 5);
}

describe('ClipPoseSampler', () => {
  // root -> arm (rotating about z over the clip) -> hand
  const model = {
    nodes: [
      {
        name: 'root',
        children: [1],
        translation: [1, 0, 0],
        rotation: [0, 0, 0, 1],
        scale: [2, 2, 2],
      },
      {
        name: 'arm',
        children: [2],
        translation: [0, 1, 0],
        rotation: [0, 0, 0, 1],
        scale: [1, 1, 1],
      },
      {
        name: 'hand',
        children: [],
        translation: [1, 0, 0],
        rotation: [0, 0, 0, 1],
        scale: [1, 1, 1],
      },
    ],
    roots: [0],
    instances: [],
    meshes: [],
  } as unknown as GLTFModel;
  const s = Math.SQRT1_2;
  const clip: AnimationClip = {
    name: 'wave',
    duration: 2,
    channels: [{ node: 1, path: 'rotation', sampler: 0 }],
    samplers: [
      {
        input: new Float32Array([0, 2]),
        output: new Float32Array([0, 0, 0, 1, 0, 0, s, s]),
        interpolation: 'LINEAR',
      },
    ],
    parameters: [],
    objects: { activation: [], blendShapes: [] },
    events: [],
  };

  it('composes a node along its parent chain as the full pose does', () => {
    const sampler = new ClipPoseSampler();
    const out = mat4.create();
    for (const time of [0, 0.7, 2]) {
      const all = composeAll(model, clip, time);
      sampler.nodeMatrix(model, clip, time, 2, out);
      expectMatrixClose(out, all.subarray(32, 48));
      sampler.nodeMatrix(model, clip, time, 1, out);
      expectMatrixClose(out, all.subarray(16, 32));
    }
    // At the end the arm has turned 90 degrees: the hand is 2 x (0, 1, 0) + 2 x (0, 1, 0) up
    sampler.nodeMatrix(model, clip, 2, 2, out);
    expect([out[12], out[13], out[14]].map((v) => +v.toFixed(5))).toEqual([1, 4, 0]);
  });

  it('maps played time onto the clip: wrapped when looping, held when not', () => {
    expect(clipTimeAt(clip, 5, true)).toBeCloseTo(1, 6);
    expect(clipTimeAt(clip, 5, false)).toBe(2);
    expect(clipTimeAt(clip, -0.5, true)).toBeCloseTo(1.5, 6);
  });
});

// Converted characters, when the machine-local assets are present: laevat's entrance (a
// generic clip; its ring fire hangs on quan_jnt) and a humanoid clip of yvonne's, solved
// against her Avatar on every evaluation
const hgrp = resolve(__dirname, '../../../../web-client/assets/hgrp');
const cases = [
  { actor: 'laevat', clip: 'A_actor_laevat_ui_overview_start', mount: 'quan_jnt' },
  { actor: 'yvonne', clip: 'A_actor_yvonne_interact_camera_01', mount: 'Bip001_R_Hand' },
].map((entry) => ({
  ...entry,
  model: resolve(hgrp, entry.actor, `${entry.actor}.glb`),
  avatar: resolve(hgrp, entry.actor, 'avatar.json'),
  binding: resolve(hgrp, entry.actor, 'avatar.binding.json'),
  clipFile: resolve(hgrp, entry.actor, 'clips', `${entry.clip}.glb`),
}));

describe.each(cases)('ClipPoseSampler on $actor $clip', (entry) => {
  const present = [entry.model, entry.avatar, entry.binding, entry.clipFile].every((file) =>
    existsSync(file),
  );

  async function load() {
    const io = await withGLTFCodecs(new NodeIO());
    const model = extractGLTFRig(await io.read(entry.model)) as GLTFModel;
    attachHumanoidRig(
      model,
      JSON.parse(readFileSync(entry.avatar, 'utf8')),
      JSON.parse(readFileSync(entry.binding, 'utf8')),
    );
    attachGLTFClips(model, await io.read(entry.clipFile));
    const paths = nodePaths(model.nodes!, model.roots!);
    const node = [...paths].find(([path]) => path.endsWith(entry.mount))![1];
    return { model, clip: model.animations![0], node };
  }

  it.skipIf(!present)(
    'matches the full pose at the mount, well under a frame per time',
    async () => {
      const { model, clip, node } = await load();
      const sampler = new ClipPoseSampler();
      const out = mat4.create();
      for (const time of [0, clip.duration * 0.4, clip.duration]) {
        sampler.nodeMatrix(model, clip, time, node, out);
        expectMatrixClose(out, composeAll(model, clip, time).subarray(node * 16, node * 16 + 16));
      }

      // One evaluation per simulation step: a different time every call, nothing cached
      const steps = 600;
      const start = performance.now();
      for (let i = 0; i < steps; i++) sampler.nodeMatrix(model, clip, (i + 0.5) / 60, node, out);
      const perStep = (performance.now() - start) / steps;
      console.log(
        `[clipPose] ${entry.actor} (${model.nodes!.length} nodes, ${clip.channels.length} ` +
          `channels, humanoid ${Boolean(clip.humanoid)}): ${perStep.toFixed(3)} ms per time`,
      );
      expect(perStep).toBeLessThan(1);
    },
  );
});
