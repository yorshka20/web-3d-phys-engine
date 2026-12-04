import type { GLTFModel } from '@renderer/assets/GltfModel';
import { assetRegistry } from '@renderer/webGPU/core/AssetRegistry';
import { beforeEach, describe, expect, it } from 'vitest';
import { Mesh3DComponent } from '../../../components/physics/mesh/Mesh3DComponent';
import { AnimCurvesComponent } from '../../../components/rendering/AnimCurvesComponent';
import { AnimatorStateComponent } from '../../../components/rendering/AnimatorStateComponent';
import { SkeletonComponent } from '../../../components/rendering/SkeletonComponent';
import { World } from '../../../core/ecs/World';
import { SkeletalAnimationSystem } from '../SkeletalAnimationSystem';

const ASSET = 'skeletal_animation_host';
const STEP = 0.25;

// A clip holding the node at `x` throughout, with its WeaponHide-like parameter at `hide`
function holding(name: string, x: number, hide: number) {
  return {
    name,
    duration: 2,
    channels: [{ node: 0, path: 'translation', sampler: 0 }],
    samplers: [
      {
        input: new Float32Array([0, 2]),
        output: new Float32Array([x, 0, 0, x, 0, 0]),
        interpolation: 'LINEAR',
      },
      {
        input: new Float32Array([0, 2]),
        output: new Float32Array([hide, hide]),
        interpolation: 'LINEAR',
      },
    ],
    parameters: [{ hash: 7, sampler: undefined as unknown }],
    objects: { activation: [], blendShapes: [] },
  };
}

describe('SkeletalAnimationSystem transitions', () => {
  let world: World;
  let skeleton: SkeletonComponent;
  let curves: AnimCurvesComponent;
  let animator: AnimatorStateComponent;

  beforeEach(() => {
    (World as unknown as { instance: World | null }).instance = null;
    world = new World();
    world.addSystem(new SkeletalAnimationSystem());
    const start = holding('start', 0, 1);
    const idle = holding('idle', 10, 0);
    for (const clip of [start, idle]) clip.parameters[0].sampler = clip.samplers[1];
    const model = {
      nodes: [
        {
          name: 'root',
          children: [],
          translation: [0, 0, 0],
          rotation: [0, 0, 0, 1],
          scale: [1, 1, 1],
        },
      ],
      roots: [0],
      instances: [],
      meshes: [],
      skins: [],
      animations: [start, idle],
    } as unknown as GLTFModel;
    assetRegistry.register<'gltf'>(ASSET, model as never, {
      type: 'gltf',
      memorySize: 1,
      dependencies: [],
    });

    const host = world.createEntity('object');
    host.addComponent(
      world.createComponent(Mesh3DComponent, {
        descriptor: { type: 'gltf', primitiveType: 'triangle-list', assetId: ASSET },
      }),
    );
    skeleton = world.createComponent(SkeletonComponent, {
      clipIndex: 0,
      loop: false,
      playing: true,
    }) as SkeletonComponent;
    host.addComponent(skeleton);
    curves = world.createComponent(AnimCurvesComponent, {}) as AnimCurvesComponent;
    host.addComponent(curves);
    animator = world.createComponent(AnimatorStateComponent, {
      byClip: new Map([
        [
          'start',
          [
            {
              path: 'Base Layer.Start',
              clip: 'start',
              loop: false,
              layers: [],
              // Leaves at half its length, crossfading for half a second into idle's middle
              exit: {
                state: 'Base Layer.Idle',
                exitTime: 0.5,
                duration: 0.5,
                fixedDuration: true,
                offset: 0.25,
              },
            },
          ],
        ],
        ['idle', [{ path: 'Base Layer.Idle', clip: 'idle', loop: true, layers: [] }]],
      ]),
    }) as AnimatorStateComponent;
    animator.following = true;
    host.addComponent(animator);
    world.addEntity(host);
  });

  const x = () => skeleton.translations![0];

  it('leaves on exit time and crossfades for the transition duration', async () => {
    for (let i = 0; i < 3; i++) await world.updateRender(STEP);
    expect(skeleton.clipIndex).toBe(0);
    expect(x()).toBe(0);

    // 1 s played = exit time 0.5 of 2 s: the handover, idle entering at offset 0.25 (0.5 s)
    await world.updateRender(STEP);
    expect(skeleton.clipIndex).toBe(1);
    expect(skeleton.time).toBeCloseTo(0.5);
    expect(skeleton.fade).toMatchObject({ clipIndex: 0, progress: 0, duration: 0.5 });
    expect(x()).toBeCloseTo(0);

    await world.updateRender(STEP);
    expect(x()).toBeCloseTo(5);
    // Parameters blend with the pose
    expect(curves.values.get(7)).toBeCloseTo(0.5);

    await world.updateRender(STEP);
    expect(skeleton.fade).toBeUndefined();
    expect(x()).toBeCloseTo(10);
    expect(animator.stateOf('idle')?.path).toBe('Base Layer.Idle');
  });

  it('cuts when the cue has no crossfade, and a seek ends a crossfade', async () => {
    animator.following = false;
    skeleton.next = { clipIndex: 1, loop: true };
    for (let i = 0; i < 8; i++) await world.updateRender(STEP);
    // A one-shot clip hands over at its end, 2 s in
    expect(skeleton.clipIndex).toBe(1);
    expect(skeleton.fade).toBeUndefined();
    expect(x()).toBeCloseTo(10);

    skeleton.fade = {
      clipIndex: 0,
      loop: false,
      time: 0,
      elapsed: 0,
      progress: 0,
      duration: 1,
    };
    skeleton.time = 0;
    expect(skeleton.fade).toBeUndefined();
  });
  it('replays a one-shot state looped by playback, and runs a looping one on', async () => {
    animator.following = false;
    skeleton.loop = true;
    for (let i = 0; i < 9; i++) await world.updateRender(STEP);
    // 2.25 s into a 2 s state whose motion does not loop: entered again 0.25 s ago
    expect(skeleton.time).toBeCloseTo(0.25);
    expect(skeleton.elapsed).toBeCloseTo(0.25);

    skeleton.clipIndex = 1;
    skeleton.time = 0;
    for (let i = 0; i < 9; i++) await world.updateRender(STEP);
    expect(skeleton.time).toBeCloseTo(0.25);
    expect(skeleton.elapsed).toBeCloseTo(2.25);
  });
});
