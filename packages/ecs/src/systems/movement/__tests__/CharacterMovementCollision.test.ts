import { beforeEach, describe, expect, it } from 'vitest';
import { CharacterMovementComponent } from '../../../components/movement/CharacterMovementComponent';
import { MoveIntentComponent } from '../../../components/movement/MoveIntentComponent';
import { ColliderComponent } from '../../../components/physics/ColliderComponent';
import { Transform3DComponent } from '../../../components/physics/Transform3DComponent';
import { World } from '../../../core/ecs/World';
import type { Vec3 } from '../../../types/types';
import { CollisionWorldSystem } from '../../physics/CollisionWorldSystem';
import { CharacterMovementSystem } from '../CharacterMovementSystem';
import { testTuning } from './tuning';

describe('CharacterMovementSystem in the collision world', () => {
  let world: World;
  let intent: MoveIntentComponent;
  let movement: CharacterMovementComponent;
  let body: ColliderComponent;

  const box = (center: Vec3, halfExtents: Vec3) => {
    const entity = world.createEntity('object');
    entity.addComponent(
      world.createComponent(ColliderComponent, { shape3D: { kind: 'box', center, halfExtents } }),
    );
    world.addEntity(entity);
  };

  // Plays `seconds` of frames; whether the character was in the air on any of them
  const run = async (seconds: number) => {
    let flew = false;
    for (let t = 0; t < seconds; t += 1 / 60) {
      await world.updateRender(1 / 60);
      flew ||= movement.airborne;
    }
    return flew;
  };

  beforeEach(async () => {
    (World as unknown as { instance: World | null }).instance = null;
    world = new World();
    world.addSystem(new CollisionWorldSystem());
    world.addSystem(new CharacterMovementSystem());
    await world.initSystems();
    // Floor top at y = 0; a step 0.3 high over x 2..6; a ledge 2 high over x -10..-2
    box([0, -0.5, 0], [50, 0.5, 50]);
    box([4, 0.15, 0], [2, 0.15, 5]);
    box([-6, 1, 0], [4, 1, 5]);

    const character = world.createEntity('object');
    intent = world.createComponent(MoveIntentComponent, {}) as MoveIntentComponent;
    movement = world.createComponent(CharacterMovementComponent, {
      tuning: testTuning({ jumpHeight: 1 }),
    }) as CharacterMovementComponent;
    body = world.createComponent(ColliderComponent, {
      shape3D: { kind: 'capsule', radius: 0.35, height: 1.7 },
    }) as ColliderComponent;
    character.addComponent(world.createComponent(Transform3DComponent, { position: [0, 0, 0] }));
    for (const component of [intent, movement, body]) character.addComponent(component);
    world.addEntity(character);
  });

  it('walks up onto a step and stands on it', async () => {
    intent.direction[0] = 1;
    expect(await run(1.5)).toBe(false);
    expect(movement.ground![0]).toBeGreaterThan(2.5);
    expect(movement.ground![1]).toBeCloseTo(0.3, 2);
  });

  it('falls off a ledge and lands on the floor below', async () => {
    movement.ground = [-3, 2, 0];
    intent.direction[0] = 1;
    expect(await run(0.6)).toBe(true);
    // A fall is no jump: nothing the character does is cut for it
    expect(movement.jumping).toBe(false);
    intent.direction[0] = 0;
    await run(2);
    expect(movement.airborne).toBe(false);
    expect(movement.jumping).toBe(false);
    expect(movement.ground![1]).toBeCloseTo(0, 2);
    expect(movement.height).toBe(0);
  });

  it('jumps and lands back where it stands', async () => {
    intent.jump = true;
    await world.updateRender(1 / 60);
    expect(movement.airborne).toBe(true);
    await run(0.2);
    expect(movement.height).toBeGreaterThan(0.2);
    await run(2);
    expect(movement.airborne).toBe(false);
    expect(movement.ground![1]).toBeCloseTo(0, 2);
  });

  it('moves over the level plane once its body is disabled', async () => {
    body.enabled = false;
    intent.direction[0] = 1;
    await run(1.5);
    expect(movement.ground![0]).toBeGreaterThan(2.5);
    expect(movement.ground![1]).toBe(0);
  });
});
