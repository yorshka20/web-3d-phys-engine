import type { AnimGraphDef } from '@animation/graph/graph';
import { AnimGraphInstance, compileAnimGraph } from '@animation/graph/program';
import type { GLTFModel } from '@renderer/assets/GltfModel';
import { assetRegistry } from '@renderer/webGPU/core/AssetRegistry';
import { beforeEach, describe, expect, it } from 'vitest';
import { Mesh3DComponent } from '../../../components/physics/mesh/Mesh3DComponent';
import { AnimCurvesComponent } from '../../../components/rendering/AnimCurvesComponent';
import { AnimEventsComponent } from '../../../components/rendering/AnimEventsComponent';
import { AnimGraphComponent } from '../../../components/rendering/AnimGraphComponent';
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
    events: [],
  };
}

describe('SkeletalAnimationSystem', () => {
  let world: World;
  let skeleton: SkeletonComponent;
  let curves: AnimCurvesComponent;
  let playback: AnimGraphComponent;
  let events: AnimEventsComponent;

  beforeEach(() => {
    (World as unknown as { instance: World | null }).instance = null;
    world = new World();
    world.addSystem(new SkeletalAnimationSystem());
    const start = holding('start', 0, 1);
    const idle = holding('idle', 10, 0);
    idle.events = [0, 0.6, 1.5].map((time) => ({
      time,
      functionName: `at${time}`,
      stringParameter: '',
      floatParameter: time,
      intParameter: 0,
    })) as never;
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
    skeleton = world.createComponent(SkeletonComponent, {}) as SkeletonComponent;
    host.addComponent(skeleton);
    curves = world.createComponent(AnimCurvesComponent, {}) as AnimCurvesComponent;
    host.addComponent(curves);
    playback = world.createComponent(AnimGraphComponent, {}) as AnimGraphComponent;
    host.addComponent(playback);
    events = world.createComponent(AnimEventsComponent, {}) as AnimEventsComponent;
    host.addComponent(events);
    world.addEntity(host);
  });

  const x = () => skeleton.translations![0];
  const play = (def: AnimGraphDef) => {
    playback.graph = new AnimGraphInstance(compileAnimGraph(def));
  };

  it('holds the bind pose without a graph', async () => {
    await world.updateRender(STEP);
    expect(x()).toBe(0);
    expect(playback.current).toBeUndefined();
  });

  it('leaves on exit time and crossfades for the transition duration', async () => {
    // start leaves at half its length, crossfading for half a second into idle's quarter
    play({
      name: 'entrance',
      root: {
        kind: 'stateMachine',
        entry: 'Start',
        states: {
          Start: { kind: 'clip', clip: 'start', loop: false },
          Idle: { kind: 'clip', clip: 'idle' },
        },
        transitions: [{ from: 'Start', to: 'Idle', exitTime: 0.5, duration: 0.5, offset: 0.25 }],
      },
    });
    for (let i = 0; i < 3; i++) await world.updateRender(STEP);
    expect(playback.current?.state).toBe('Start');
    expect(x()).toBe(0);

    // 1 s played = exit time 0.5 of 2 s: idle enters at 0.25 of its 2 s, and plays from now on
    await world.updateRender(STEP);
    expect(playback.current).toMatchObject({ state: 'Idle', elapsed: 0.5, time: 0.5 });
    expect(x()).toBeCloseTo(0);

    await world.updateRender(STEP);
    expect(x()).toBeCloseTo(5);
    // Parameters blend with the pose
    expect(curves.values.get(7)).toBeCloseTo(0.5);

    await world.updateRender(STEP);
    expect(x()).toBeCloseTo(10);
    expect(curves.values.get(7)).toBe(0);
  });

  it('moves no clock while paused, and scales the clocks by the playback speed', async () => {
    play({ name: 'idle', root: { kind: 'clip', clip: 'idle' } });
    playback.playing = false;
    await world.updateRender(STEP);
    expect(playback.current?.elapsed).toBe(0);
    playback.playing = true;
    playback.speed = 2;
    await world.updateRender(STEP);
    expect(playback.current?.elapsed).toBeCloseTo(2 * STEP);
  });

  it("fires the playing clip's events as its clock passes them, loops included", async () => {
    play({ name: 'idle', root: { kind: 'clip', clip: 'idle' } });
    const fired = async () => {
      await world.updateRender(STEP);
      return events.fired.map((event) => event.functionName);
    };
    // Entering the clip fires what is keyed at its start
    expect(await fired()).toEqual(['at0']);
    expect(await fired()).toEqual([]);
    expect(await fired()).toEqual(['at0.6']);
    for (let i = 0; i < 2; i++) await fired();
    expect(await fired()).toEqual(['at1.5']);
    expect(await fired()).toEqual([]);
    // 2 s: the clock wraps onto the clip's start
    expect(await fired()).toEqual(['at0']);

    playback.playing = false;
    expect(await fired()).toEqual([]);
  });
});
