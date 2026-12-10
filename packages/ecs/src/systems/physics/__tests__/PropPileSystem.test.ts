import { GLTF_DEFAULT_MATERIAL } from '@renderer/assets/GltfModel';
import { beforeEach, describe, expect, it } from 'vitest';
import { PropStrikesComponent } from '../../../components/combat/PropStrikesComponent';
import { ColliderComponent } from '../../../components/physics/ColliderComponent';
import { PropPile } from '../../../components/physics/PropPile';
import {
  type RigidPropKind,
  RigidPropsComponent,
} from '../../../components/physics/RigidPropsComponent';
import { Transform3DComponent } from '../../../components/physics/Transform3DComponent';
import { InstanceRenderComponent } from '../../../components/rendering/InstanceRenderComponent';
import { World } from '../../../core/ecs/World';
import { createRigidProps } from '../../../entities/rigidProps';
import { CollisionWorldSystem } from '../CollisionWorldSystem';
import { PropActionSystem } from '../PropActionSystem';
import { PropDynamicsSystem } from '../PropDynamicsSystem';
import { PropPileSystem } from '../PropPileSystem';

const UNIT = 4;
const LEAF: RigidPropKind = {
  id: 'leaf',
  halfExtents: [0.04, 0.001, 0.025],
  mass: 0.001,
  air: 'plate',
  material: GLTF_DEFAULT_MATERIAL,
};

describe('PropPileSystem', () => {
  let world: World;
  let collision: CollisionWorldSystem;

  const run = async (seconds: number) => {
    for (let t = 0; t < seconds; t += 1 / 60) await world.updateRender(1 / 60);
  };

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
  });

  // Leaves on a grid 0.5 world units apart, `height` up, in a field that heaps them
  const leaves = (count: number, height: number) => {
    const entity = createRigidProps(world, {
      label: 'leaves',
      unit: UNIT,
      kinds: [LEAF],
      props: Array.from({ length: count }, (_, i) => ({
        kind: 0,
        position: [(i % 4) * 0.5, height, Math.floor(i / 4) * 0.5] as [number, number, number],
        rotation: [0, 0, 0, 1] as [number, number, number, number],
      })),
    });
    const field = entity.getComponent<RigidPropsComponent>(RigidPropsComponent.componentName);
    field.pile = new PropPile(count, 2 * LEAF.halfExtents[0] * UNIT);
    return { entity, field };
  };

  it('lays the leaves that come to rest in the heaps, their bodies out of the world', async () => {
    const { entity, field } = leaves(8, 0.5);
    await run(4);
    const bodies = collision.propBodies(field)!;
    for (let i = 0; i < 8; i++) {
      expect(field.pile!.holds(i)).toBe(true);
      expect(bodies[i].isEnabled()).toBe(false);
    }
    // The record shows the heap's pose, not the body's
    const { records } = entity.getComponent<InstanceRenderComponent>(
      InstanceRenderComponent.componentName,
    ).batches[0];
    const slot = field.slots[3];
    expect(records.kind === 'upload' && records.data[slot * 16 + 7]).toBeCloseTo(
      field.pile!.pose[3 * 7 + 1],
      5,
    );
  });

  it('heaps only what rests on the ground: a leaf lying on a loose box stays a body', async () => {
    const crate: RigidPropKind = {
      id: 'crate',
      halfExtents: [0.4, 0.15, 0.4],
      mass: 20,
      air: 'body',
      material: GLTF_DEFAULT_MATERIAL,
    };
    createRigidProps(world, {
      label: 'crate',
      unit: UNIT,
      kinds: [crate],
      props: [{ kind: 0, position: [0.75, 0.15 * UNIT, 0.25], rotation: [0, 0, 0, 1] }],
    });
    // Two rows over the crate (x 0..1.5, z 0 and 0.5), two beside it on the floor
    const { field } = leaves(8, 2);
    field.props[6].position = [6, 2, 0];
    field.props[7].position = [6.5, 2, 0];
    await run(5);
    const bodies = collision.propBodies(field)!;
    for (let i = 0; i < 6; i++) {
      expect(bodies[i].translation().y).toBeGreaterThan(0.2 * UNIT);
      expect(field.pile!.holds(i)).toBe(false);
    }
    expect(field.pile!.holds(6)).toBe(true);
    expect(field.pile!.holds(7)).toBe(true);
  });

  it('gathers a pull’s leaves into a cluster at its center', async () => {
    const { field } = leaves(16, 0.5);
    await run(4);
    const caster = world.createEntity('object');
    caster.addComponent(
      world.createComponent(Transform3DComponent, {
        position: [0.75, 0, 0.75],
        scale: [UNIT, UNIT, UNIT],
      }),
    );
    const strikes = world.createComponent(PropStrikesComponent, undefined) as PropStrikesComponent;
    caster.addComponent(strikes);
    world.addEntity(caster);
    strikes.active.push({
      effect: { kind: 'pull', radius: 1, share: 0.85, flight: 0.4, center: 'caster' },
      dealt: false,
      hits: new Set(),
    });
    // Mid-flight the leaves are on their way into the one cluster
    await run(0.2);
    expect(field.pile!.clusters).toHaveLength(1);
    await run(0.3);
    expect(field.pile!.clustered + field.pile!.airborne + field.pile!.settling).toBeGreaterThan(0);
  });
});
