import { GLTF_DEFAULT_MATERIAL } from '@renderer/assets/GltfModel';
import { quat, vec3 } from 'gl-matrix';
import { beforeEach, describe, expect, it } from 'vitest';
import { ColliderComponent } from '../../../components/physics/ColliderComponent';
import {
  type RigidPropKind,
  RigidPropsComponent,
} from '../../../components/physics/RigidPropsComponent';
import { Transform3DComponent } from '../../../components/physics/Transform3DComponent';
import { WakeEmitterComponent } from '../../../components/physics/WakeEmitterComponent';
import { World } from '../../../core/ecs/World';
import { createRigidProps } from '../../../entities/rigidProps';
import { CollisionWorldSystem } from '../CollisionWorldSystem';
import { PropDynamicsSystem } from '../PropDynamicsSystem';
import { aeroForce, throwVelocity } from '../propAir';

const UNIT = 4;
const LEAF: RigidPropKind = {
  id: 'leaf',
  halfExtents: [0.04, 0.001, 0.025],
  mass: 0.001,
  air: 'plate',
  material: GLTF_DEFAULT_MATERIAL,
};
const BOX: RigidPropKind = {
  id: 'box',
  halfExtents: [0.06, 0.06, 0.06],
  mass: 0.3,
  air: 'body',
  material: GLTF_DEFAULT_MATERIAL,
};
const scratch = { normal: vec3.create(), along: vec3.create(), axis: vec3.create() };

describe('aeroForce', () => {
  it('holds a falling flat leaf near its broadside terminal speed', () => {
    // Weight balances face pressure at v² = 2 m g / (ρ C A)
    const terminal = Math.sqrt((2 * 0.001 * 9.81) / (1.2 * 1.2 * 4 * 0.04 * 0.025));
    const force = vec3.create();
    aeroForce(
      LEAF,
      quat.create(),
      [0, -terminal * UNIT, 0],
      [0, 0, 0],
      UNIT,
      1 / 60,
      force,
      vec3.create(),
      scratch,
    );
    expect(force[1] / UNIT).toBeCloseTo(0.001 * 9.81, 5);
  });

  it('presses a tilted leaf along its normal, which lifts it in a level flow', () => {
    const tilted = quat.setAxisAngle(quat.create(), [0, 0, 1], Math.PI / 6);
    const force = vec3.create();
    aeroForce(
      LEAF,
      tilted,
      [0, 0, 0],
      [-4 * UNIT, 0, 0],
      UNIT,
      1 / 60,
      force,
      vec3.create(),
      scratch,
    );
    expect(force[1]).toBeGreaterThan(0);
  });

  it('never changes the prop’s velocity past the air’s within a frame', () => {
    const force = vec3.create();
    aeroForce(
      LEAF,
      quat.create(),
      [0, 0, 0],
      [0, 1000, 0],
      UNIT,
      1 / 60,
      force,
      vec3.create(),
      scratch,
    );
    expect((vec3.length(force) / LEAF.mass) * (1 / 60)).toBeLessThanOrEqual(1000 + 1e-6);
  });
});

describe('throwVelocity', () => {
  it('lands the throw where it aims, after the time asked', () => {
    const g = 9.81 * UNIT;
    const v = throwVelocity(vec3.create(), [3, 0, 1], [0, 0, 0], 0.5, g);
    const t = 0.5;
    expect(3 + v[0] * t).toBeCloseTo(0, 6);
    expect(v[1] * t - (g * t * t) / 2).toBeCloseTo(0, 6);
  });
});

describe('PropDynamicsSystem air', () => {
  let world: World;
  let collision: CollisionWorldSystem;

  beforeEach(async () => {
    (World as unknown as { instance: World | null }).instance = null;
    world = new World();
    collision = new CollisionWorldSystem();
    world.addSystem(collision);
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

  const bodiesOf = (kinds: RigidPropKind[], positions: [number, number, number][]) => {
    const entity = createRigidProps(world, {
      label: 'props',
      unit: UNIT,
      kinds,
      props: positions.map((position, kind) => ({ kind, position, rotation: [0, 0, 0, 1] })),
    });
    return () =>
      collision.propBodies(
        entity.getComponent<RigidPropsComponent>(RigidPropsComponent.componentName),
      )!;
  };

  it('lets a leaf flutter down far slower than a box falls', async () => {
    const bodies = bodiesOf(
      [LEAF, BOX],
      [
        [0, 12, 0],
        [3, 12, 0],
      ],
    );
    for (let i = 0; i < 30; i++) await world.updateRender(1 / 60);
    const [leaf, box] = bodies();
    expect(-leaf.linvel().y).toBeLessThan(3 * UNIT);
    expect(-box.linvel().y).toBeGreaterThan(4 * UNIT);
  });

  it('sweeps resting leaves along a passing wake, and barely stirs a box', async () => {
    const bodies = bodiesOf(
      [LEAF, BOX],
      [
        [0, 0.004, 0],
        [0, 0.24, 1],
      ],
    );
    for (let i = 0; i < 60; i++) await world.updateRender(1 / 60);
    const start = bodies().map((b) => ({ ...b.translation() }));
    // A foot-sized point running over the leaf along +x at 6 m/s, just above the ground
    const mover = world.createEntity('object');
    mover.addComponent(
      world.createComponent(Transform3DComponent, {
        position: [-4, 0.05 * UNIT, 0],
        scale: [UNIT, UNIT, UNIT],
      }),
    );
    mover.addComponent(
      world.createComponent(WakeEmitterComponent, {
        points: [{ local: [0, 0, 0], radius: 0.4 }],
      }),
    );
    world.addEntity(mover);
    const transform = mover.getComponent<Transform3DComponent>(Transform3DComponent.componentName);
    for (let i = 0; i < 60; i++) {
      const [x, y, z] = transform.position;
      transform.setPosition([x + (6 * UNIT) / 60, y, z]);
      await world.updateRender(1 / 60);
    }
    for (let i = 0; i < 60; i++) await world.updateRender(1 / 60);
    const [leaf, box] = bodies().map((b) => b.translation());
    const leafMoved = Math.hypot(leaf.x - start[0].x, leaf.z - start[0].z);
    const boxMoved = Math.hypot(box.x - start[1].x, box.z - start[1].z);
    expect(leafMoved).toBeGreaterThan(0.2 * UNIT);
    expect(boxMoved).toBeLessThan(0.02 * UNIT);
  });
});
