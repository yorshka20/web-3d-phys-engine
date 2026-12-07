import { beforeEach, describe, expect, it } from 'vitest';
import { ParticleRenderComponent } from '../../../components/rendering/ParticleRenderComponent';
import { VisibilityParentComponent } from '../../../components/rendering/VisibilityParentComponent';
import { MeshRenderComponent } from '../../../components/rendering/render/MeshRenderComponent';
import { Entity } from '../../../core/ecs/Entity';
import { World } from '../../../core/ecs/World';
import { isDrawn } from '../visibility';

describe('isDrawn', () => {
  let world: World;

  beforeEach(() => {
    (World as unknown as { instance: World | null }).instance = null;
    world = new World();
  });

  function add(visible: boolean, kind: 'mesh' | 'particles', parent?: Entity): Entity {
    const entity = world.createEntity('object');
    if (kind === 'mesh') {
      entity.addComponent(world.createComponent(MeshRenderComponent, { visible }));
    } else {
      const render = world.createComponent(ParticleRenderComponent, {}) as ParticleRenderComponent;
      render.visible = visible;
      entity.addComponent(render);
    }
    if (parent) {
      entity.addComponent(world.createComponent(VisibilityParentComponent, { parent: parent.id }));
    }
    world.addEntity(entity);
    return entity;
  }

  it('ANDs the switches up the chain', () => {
    const host = add(true, 'mesh');
    const effect = add(true, 'particles', host);
    const mesh = add(true, 'mesh', effect);
    expect(isDrawn(world, mesh)).toBe(true);

    host.getComponent<MeshRenderComponent>(MeshRenderComponent.componentName).visible = false;
    expect(isDrawn(world, effect)).toBe(false);
    expect(isDrawn(world, mesh)).toBe(false);
  });

  it('keeps an entity hidden by its own switch whatever its parent', () => {
    const host = add(true, 'mesh');
    expect(isDrawn(world, add(false, 'particles', host))).toBe(false);
  });

  it('hides an entity whose parent is not in the world', () => {
    const host = world.createEntity('object');
    const effect = add(true, 'particles', host);
    expect(isDrawn(world, effect)).toBe(false);
  });

  it('takes the entities drawn with a removed parent off the world with it', () => {
    const host = add(true, 'mesh');
    const effect = add(true, 'particles', host);
    world.removeEntity(host);
    expect(world.getEntityById(effect.id)).toBeUndefined();
  });
});
