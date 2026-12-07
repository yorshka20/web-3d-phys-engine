import { beforeEach, describe, expect, it } from 'vitest';
import { SocketComponent } from '../../../components/rendering/SocketComponent';
import { VisibilityParentComponent } from '../../../components/rendering/VisibilityParentComponent';
import type { Entity } from '../Entity';
import { World } from '../World';

describe('World owner cascade', () => {
  let world: World;
  const spawn = (): Entity => {
    const entity = world.createEntity('object');
    world.addEntity(entity);
    return entity;
  };

  beforeEach(() => {
    Reflect.set(World, 'instance', undefined);
    world = new World();
  });

  it('removes the entities carried on or drawn with a removed one, down the chain', () => {
    const character = spawn();
    const weapon = spawn();
    weapon.addComponent(
      world.createComponent(SocketComponent, { host: character.id, local: new Float32Array(16) }),
    );
    const glow = spawn();
    glow.addComponent(world.createComponent(VisibilityParentComponent, { parent: weapon.id }));
    const bystander = spawn();
    const ids = [character, weapon, glow].map((entity) => entity.id);
    const removed: string[] = [];
    world.onEntityRemoved.subscribe((entity) => removed.push(entity.id));

    world.removeEntity(character);
    expect(removed).toEqual(ids);
    expect(world.getEntityById(bystander.id)).toBe(bystander);
    expect(ids.map((id) => world.getEntityById(id))).toEqual([undefined, undefined, undefined]);
  });

  it('ignores removing an entity a cascade already took', () => {
    const character = spawn();
    const effect = spawn();
    effect.addComponent(world.createComponent(VisibilityParentComponent, { parent: character.id }));
    let removals = 0;
    world.onEntityRemoved.subscribe(() => removals++);
    world.removeEntity(character);
    world.removeEntity(effect);
    expect(removals).toBe(2);
  });
});
