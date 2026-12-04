import type { VfxEffect } from '@renderer/assets/vfx/types';
import { beforeEach, describe, expect, it } from 'vitest';
import { Transform3DComponent } from '../../../components/physics/Transform3DComponent';
import { Mesh3DComponent } from '../../../components/physics/mesh/Mesh3DComponent';
import { EffectMeshComponent } from '../../../components/rendering/EffectMeshComponent';
import { ParticleEffectComponent } from '../../../components/rendering/ParticleEffectComponent';
import { ParticleRenderComponent } from '../../../components/rendering/ParticleRenderComponent';
import { WebGPU3DRenderComponent } from '../../../components/rendering/render/WebGPU3DRenderComponent';
import { Entity } from '../../../core/ecs/Entity';
import { World } from '../../../core/ecs/World';
import { EffectMeshSystem } from '../EffectMeshSystem';
import { effect, resources } from '../particles/__tests__/fixtures';
import type { ParticleEffectResources } from '../particles/ParticleEffectSimulation';

// root -> holder (0.5 up) -> stick (0.25 along x, scaled 2); `hidden` sits on an inactive node
const popsicle: VfxEffect = {
  ...effect(),
  nodes: [
    ...effect().nodes,
    {
      name: 'holder',
      parent: 0,
      position: [0, 0.5, 0],
      rotation: [0, 0, 0, 1],
      scale: [1, 1, 1],
      active: true,
    },
    {
      name: 'stick',
      parent: 1,
      position: [0.25, 0, 0],
      rotation: [0, 0, 0, 1],
      scale: [2, 2, 2],
      active: true,
    },
    {
      name: 'off',
      parent: 0,
      position: [0, 0, 0],
      rotation: [0, 0, 0, 1],
      scale: [1, 1, 1],
      active: false,
    },
  ],
  meshRenderers: [
    { node: 2, mesh: 'meshes/stick.glb', materials: ['M_stick'] },
    { node: 3, mesh: 'meshes/hidden.glb', materials: ['M_hidden'] },
    { node: 1, mesh: 'meshes/undrawn.glb', materials: ['M_undrawn'] },
  ],
};

// The undrawn renderer is not listed: its material has no implementation
const meshResources: ParticleEffectResources = {
  ...resources,
  meshRenderers: [
    { renderer: 0, assetId: 'stick_model' },
    { renderer: 1, assetId: 'hidden_model' },
  ],
};

describe('EffectMeshSystem', () => {
  let world: World;

  beforeEach(() => {
    (World as unknown as { instance: World | null }).instance = null;
    world = new World();
    world.addSystem(new EffectMeshSystem());
  });

  function spawnEffect(fxResources = meshResources): Entity {
    const entity = world.createEntity('effect');
    entity.addComponent(
      world.createComponent(ParticleEffectComponent, {
        effect: popsicle,
        resources: fxResources,
        clock: { kind: 'free' },
      }),
    );
    entity.addComponent(world.createComponent(ParticleRenderComponent, undefined as never));
    entity.addComponent(world.createComponent(Transform3DComponent, { position: [1, 2, 3] }));
    world.addEntity(entity);
    return entity;
  }

  function meshes(): Entity[] {
    return world.getEntitiesWithComponents([EffectMeshComponent]);
  }

  it("draws each listed renderer on an active node as a glTF mesh entity at the node's pose", async () => {
    spawnEffect();
    await world.updateRender(1 / 60);
    const [stick] = meshes();
    expect(meshes()).toHaveLength(1);
    expect(
      stick.getComponent<Mesh3DComponent>(Mesh3DComponent.componentName).descriptor,
    ).toMatchObject({ type: 'gltf', assetId: 'stick_model' });
    const placed = stick
      .getComponent<Transform3DComponent>(Transform3DComponent.componentName)
      .getWorldMatrix();
    // effect root (1, 2, 3) x holder (0, 0.5, 0) x stick (0.25, 0, 0) scaled 2
    expect([placed[12], placed[13], placed[14]]).toEqual([1.25, 2.5, 3]);
    expect(placed[0]).toBe(2);
    expect(
      stick
        .getComponent<WebGPU3DRenderComponent>(WebGPU3DRenderComponent.componentName)
        .isVisible(),
    ).toBe(true);
  });

  it('follows the effect root and its visibility', async () => {
    const fx = spawnEffect();
    await world.updateRender(1 / 60);
    fx.getComponent<Transform3DComponent>(Transform3DComponent.componentName).parentMatrix =
      Float32Array.from([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 10, 0, 0, 1]);
    fx.getComponent<ParticleRenderComponent>(ParticleRenderComponent.componentName).visible = false;
    await world.updateRender(1 / 60);
    const [stick] = meshes();
    const matrix = stick
      .getComponent<Transform3DComponent>(Transform3DComponent.componentName)
      .getWorldMatrix();
    expect(matrix[12]).toBe(11.25);
    expect(
      stick
        .getComponent<WebGPU3DRenderComponent>(WebGPU3DRenderComponent.componentName)
        .isVisible(),
    ).toBe(false);
  });

  it('removes the meshes with their effect, and respawns them for new resources', async () => {
    const fx = spawnEffect();
    await world.updateRender(1 / 60);
    const first = meshes()[0].id;

    const component = fx.getComponent<ParticleEffectComponent>(
      ParticleEffectComponent.componentName,
    );
    component.resources = { ...meshResources };
    await world.updateRender(1 / 60);
    expect(meshes()).toHaveLength(1);
    expect(meshes()[0].id).not.toBe(first);

    world.removeEntity(fx);
    await world.updateRender(1 / 60);
    expect(meshes()).toHaveLength(0);
  });

  it('stands a skinned renderer at the effect root and poses its palette from its bones', async () => {
    const skinned: VfxEffect = {
      ...popsicle,
      meshRenderers: [
        {
          node: 1,
          mesh: 'meshes/ribbon.glb',
          materials: ['M_ribbon'],
          // One bone, the stick; its bind pose moves the mesh 1 down
          skin: { bones: [2], bindPoses: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, -1, 0, 1] },
        },
      ],
    };
    const entity = world.createEntity('effect');
    entity.addComponent(
      world.createComponent(ParticleEffectComponent, {
        effect: skinned,
        resources: { ...resources, meshRenderers: [{ renderer: 0, assetId: 'ribbon_model' }] },
        clock: { kind: 'free' },
      }),
    );
    entity.addComponent(world.createComponent(ParticleRenderComponent, undefined as never));
    entity.addComponent(world.createComponent(Transform3DComponent, { position: [1, 2, 3] }));
    world.addEntity(entity);
    await world.updateRender(1 / 60);

    // Its own node (holder, 0.5 up) does not move it
    const [ribbon] = meshes();
    const placed = ribbon
      .getComponent<Transform3DComponent>(Transform3DComponent.componentName)
      .getWorldMatrix();
    expect([placed[12], placed[13], placed[14]]).toEqual([1, 2, 3]);
    const palette = ribbon.getComponent<EffectMeshComponent>(
      EffectMeshComponent.componentName,
    ).palette!;
    // stick-to-root (0.25, 0.5, 0, scale 2) x bind pose (0, -1, 0)
    expect([palette[0], palette[12], palette[13], palette[14]]).toEqual([2, 0.25, -1.5, 0]);
  });
});
