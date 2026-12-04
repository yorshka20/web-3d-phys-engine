import { beforeEach, describe, expect, it } from 'vitest';
import { Transform3DComponent } from '../../../../components/physics/Transform3DComponent';
import { ParticleEffectComponent } from '../../../../components/rendering/ParticleEffectComponent';
import { ParticleRenderComponent } from '../../../../components/rendering/ParticleRenderComponent';
import { AnimGraphComponent } from '../../../../components/rendering/AnimGraphComponent';
import type { GLTFAnimation } from '@renderer/assets/GltfModel';
import { World } from '../../../../core/ecs/World';
import { ParticleSimulationSystem } from '../../ParticleSimulationSystem';
import { effect, resources, system } from './fixtures';

const fx = effect(
  system({
    duration: 5,
    emission: {
      rateOverTime: { kind: 'const', value: 10 },
      rateOverDistance: { kind: 'const', value: 0 },
      bursts: [],
    },
  }),
);

describe('ParticleSimulationSystem', () => {
  let world: World;
  let particles: ParticleSimulationSystem;

  beforeEach(() => {
    (World as unknown as { instance: World | null }).instance = null;
    world = new World();
    particles = new ParticleSimulationSystem();
    world.addSystem(particles);
  });

  function spawn(props: ConstructorParameters<typeof ParticleEffectComponent>[0]) {
    const entity = world.createEntity('effect');
    entity.addComponent(world.createComponent(ParticleEffectComponent, props));
    entity.addComponent(world.createComponent(ParticleRenderComponent, undefined as never));
    entity.addComponent(world.createComponent(Transform3DComponent, { position: [1, 2, 3] }));
    world.addEntity(entity);
    return entity;
  }

  it('runs a free clock on the frame time and fills the render component', () => {
    const entity = spawn({ effect: fx, resources, clock: { kind: 'free' } });
    for (let i = 0; i < 33; i++) particles.update(1 / 60);
    const render = entity.getComponent<ParticleRenderComponent>(
      ParticleRenderComponent.componentName,
    );
    expect(render.batches).toHaveLength(1);
    expect(render.batches[0].count).toBe(5);
    expect(render.batches[0].batchKey).toBe(`${entity.id}:0`);
    // local space: carried by the entity's transform
    expect(render.batches[0].instances[0]).toBeCloseTo(1, 5);
  });

  it('follows the host playhead, freezes with it and re-simulates a scrub', () => {
    const host = world.createEntity('object');
    const playback = world.createComponent(AnimGraphComponent, {}) as AnimGraphComponent;
    host.addComponent(playback);
    world.addEntity(host);
    // The host's playing state, its clock at `elapsed`
    const play = (elapsed: number) => {
      playback.current = {
        clip: { name: 'clip', duration: 20 } as GLTFAnimation,
        time: elapsed,
        elapsed,
        loop: false,
        speed: 1,
        state: undefined,
      };
    };
    play(0.5);
    const entity = spawn({
      effect: fx,
      resources,
      clock: { kind: 'clip', host: host.id },
      startTime: 0.5,
    });
    const effectComponent = entity.getComponent<ParticleEffectComponent>(
      ParticleEffectComponent.componentName,
    );
    const count = () => effectComponent.simulation!.systems[0].simulation.count;

    play(1.55);
    particles.update(1 / 60);
    expect(count()).toBe(10);
    // Paused: the frame time passes, the playhead does not
    for (let i = 0; i < 10; i++) particles.update(1 / 60);
    expect(count()).toBe(10);
    // Scrubbed back
    play(1.05);
    particles.update(1 / 60);
    expect(count()).toBe(5);
    expect(effectComponent.time).toBeCloseTo(0.55, 6);

    effectComponent.stopEmitting();
    play(10);
    particles.update(1 / 60);
    expect(effectComponent.finished).toBe(true);
  });
});
