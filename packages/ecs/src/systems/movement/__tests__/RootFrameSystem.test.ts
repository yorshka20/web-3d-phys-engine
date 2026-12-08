import { beforeEach, describe, expect, it } from 'vitest';
import { Transform3DComponent } from '../../../components/physics/Transform3DComponent';
import { RootFrameComponent } from '../../../components/rendering/RootFrameComponent';
import { World } from '../../../core/ecs/World';
import { RootFrameSystem } from '../RootFrameSystem';
import { mat4, quat, vec3 } from 'gl-matrix';

describe('RootFrameSystem', () => {
  let world: World;
  let transform: Transform3DComponent;
  let frame: RootFrameComponent;

  beforeEach(() => {
    (World as unknown as { instance: World | null }).instance = null;
    world = new World();
    world.addSystem(new RootFrameSystem());
    const character = world.createEntity('object');
    transform = world.createComponent(Transform3DComponent, {
      position: [0, 0, 0],
    }) as Transform3DComponent;
    frame = world.createComponent(RootFrameComponent, {}) as RootFrameComponent;
    character.addComponent(transform);
    character.addComponent(frame);
    world.addEntity(character);
  });

  it('places the entity at home · the carried frame, the frame in home units before its scale', async () => {
    vec3.set(frame.home.position, 10, 0, 5);
    quat.fromEuler(frame.home.rotation, 0, 90, 0);
    vec3.set(frame.home.scale, 2, 2, 2);
    vec3.set(frame.translation, 1, 0, 0);
    quat.fromEuler(frame.rotation, 0, 30, 0);
    await world.updateRender(1 / 60);

    const expected = mat4.create();
    mat4.fromRotationTranslationScale(
      expected,
      frame.home.rotation,
      frame.home.position,
      frame.home.scale,
    );
    mat4.multiply(
      expected,
      expected,
      mat4.fromRotationTranslation(mat4.create(), frame.rotation, frame.translation),
    );
    const actual = transform.getWorldMatrix(mat4.create());
    for (let i = 0; i < 16; i++) expect(actual[i]).toBeCloseTo(expected[i], 5);
  });

  it('turns a quaternion back into the Euler angles the transform builds it from', () => {
    for (const [x, y, z] of [
      [30, 50, 70],
      [-120, 10, 170],
      [0, 90, 20],
    ]) {
      const rotation = quat.fromEuler(quat.create(), x, y, z);
      transform.setRotationQuat(rotation);
      const rebuilt = transform.getWorldMatrix(mat4.create());
      const expected = mat4.fromRotationTranslation(mat4.create(), rotation, transform.position);
      for (let i = 0; i < 16; i++) expect(rebuilt[i]).toBeCloseTo(expected[i], 5);
    }
  });
});
