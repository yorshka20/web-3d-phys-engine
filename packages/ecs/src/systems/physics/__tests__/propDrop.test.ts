import { GLTF_DEFAULT_MATERIAL } from '@renderer/assets/GltfModel';
import { MESH_INSTANCE, MESH_INSTANCE_FLOATS } from '@renderer/frame/types';
import { mersenne } from 'pure-rand/generator/mersenne';
import { beforeEach, describe, expect, it } from 'vitest';
import { ColliderComponent } from '../../../components/physics/ColliderComponent';
import { RigidPropsComponent } from '../../../components/physics/RigidPropsComponent';
import { InstanceRenderComponent } from '../../../components/rendering/InstanceRenderComponent';
import type { Entity } from '../../../core/ecs/Entity';
import { World } from '../../../core/ecs/World';
import { createRigidProps, dropProps, retireProps } from '../../../entities/rigidProps';
import { CollisionWorldSystem } from '../CollisionWorldSystem';
import { PropActionSystem } from '../PropActionSystem';
import { PropDynamicsSystem } from '../PropDynamicsSystem';
import { PropPileSystem } from '../PropPileSystem';

const CAPACITY = 10;
const DROP = { kind: 0, focus: [0, 0, 0] as [number, number, number], radius: 2, height: 2 };

describe('dropping and retiring props', () => {
  let world: World;
  let collision: CollisionWorldSystem;
  let entity: Entity;
  let field: RigidPropsComponent;

  const records = () => {
    const r = entity.getComponent<InstanceRenderComponent>(InstanceRenderComponent.componentName)
      .batches[0].records;
    if (r.kind !== 'upload') throw new Error('uploaded records expected');
    return r;
  };
  const bodies = () => collision.propBodies(field)!;
  const live = () => field.props.flatMap((prop, i) => (prop.dormant ? [] : [i]));

  beforeEach(async () => {
    (World as unknown as { instance: World | null }).instance = null;
    world = new World();
    collision = new CollisionWorldSystem();
    world.addSystem(collision);
    world.addSystem(new PropActionSystem());
    world.addSystem(new PropPileSystem());
    world.addSystem(new PropDynamicsSystem());
    await world.initSystems();
    const floor = world.createEntity('object');
    floor.addComponent(
      world.createComponent(ColliderComponent, {
        shape3D: { kind: 'box', center: [0, -0.5, 0], halfExtents: [50, 0.5, 50] },
      }),
    );
    world.addEntity(floor);
    entity = createRigidProps(world, {
      label: 'cubes',
      unit: 1,
      kinds: [
        {
          id: 'cube',
          halfExtents: [0.1, 0.1, 0.1],
          mass: 1,
          air: 'body',
          material: GLTF_DEFAULT_MATERIAL,
        },
      ],
      props: Array.from({ length: CAPACITY }, (_, i) => ({
        kind: 0,
        position: [0, 0, 0],
        rotation: [0, 0, 0, 1],
        seed: i,
        dormant: true,
      })),
    });
    field = entity.getComponent<RigidPropsComponent>(RigidPropsComponent.componentName);
    // A glTF prop's slot carries no seed: mark each slot with its prop's to follow it about
    field.props.forEach((prop, i) => {
      records().data[field.slots[i] * MESH_INSTANCE_FLOATS + MESH_INSTANCE.params] = prop.seed!;
    });
  });

  it('drops dormant props into the air over the disc, and no more than there are', async () => {
    // The field was added this frame: its bodies are made when its first prop is placed
    const generator = mersenne(1);
    expect(dropProps(collision, entity, 4, { ...DROP, size: [1, 1] }, generator)).toBe(4);
    expect(records().count).toBe(4);
    for (const i of live()) {
      const { x, y, z } = bodies()[i].translation();
      expect(Math.hypot(x, z)).toBeLessThanOrEqual(2);
      expect(y).toBeGreaterThanOrEqual(1.5);
    }
    expect(dropProps(collision, entity, 20, { ...DROP, size: [1, 1] }, generator)).toBe(6);
    expect(records().count).toBe(CAPACITY);
    for (let i = 0; i < 120; i++) await world.updateRender(1 / 60);
    // They fell to the floor
    for (const body of bodies()) expect(body.translation().y).toBeLessThan(0.5);
  });

  it('makes a bigger prop heavier with its volume', () => {
    dropProps(collision, entity, 1, { ...DROP, size: [2, 2] }, mersenne(1));
    expect(bodies()[live()[0]].collider(0).mass()).toBeCloseTo(8, 5);
  });

  it('retires random live props, the drawn ones keeping the first slots and their seeds', () => {
    const generator = mersenne(2);
    dropProps(collision, entity, 7, { ...DROP, size: [1, 1] }, generator);
    expect(retireProps(collision, entity, 3, generator)).toBe(3);
    expect(records().count).toBe(4);
    const drawn = live();
    expect(drawn).toHaveLength(4);
    // Every live prop draws into one of the first slots, with its own seed there
    expect(drawn.map((i) => field.slots[i]).sort()).toEqual([0, 1, 2, 3]);
    for (const i of drawn) {
      expect(records().data[field.slots[i] * MESH_INSTANCE_FLOATS + MESH_INSTANCE.params]).toBe(
        field.props[i].seed,
      );
    }
    for (const i of field.props.keys()) {
      if (!drawn.includes(i)) expect(bodies()[i].isEnabled()).toBe(false);
    }
    // What is dropped next takes the next free slot
    dropProps(collision, entity, 1, { ...DROP, size: [1, 1] }, generator);
    expect(
      live()
        .map((i) => field.slots[i])
        .sort(),
    ).toEqual([0, 1, 2, 3, 4]);
    expect(retireProps(collision, entity, 100, generator)).toBe(5);
    expect(records().count).toBe(0);
  });
});
