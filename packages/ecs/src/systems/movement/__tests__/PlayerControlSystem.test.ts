import { beforeEach, describe, expect, it } from 'vitest';
import { Input3DComponent } from '../../../components/interaction/Input3DComponent';
import { MoveIntentComponent } from '../../../components/movement/MoveIntentComponent';
import { PlayerControlComponent } from '../../../components/movement/PlayerControlComponent';
import { Transform3DComponent } from '../../../components/physics/Transform3DComponent';
import { ActiveCameraTag } from '../../../components/rendering/camera/ActiveCameraTag';
import { Camera3DComponent } from '../../../components/rendering/camera/Camera3DComponent';
import { World } from '../../../core/ecs/World';
import { PlayerControlSystem } from '../PlayerControlSystem';

describe('PlayerControlSystem', () => {
  let world: World;
  let keys: Input3DComponent;
  let intent: MoveIntentComponent;

  beforeEach(() => {
    (World as unknown as { instance: World | null }).instance = null;
    world = new World();
    world.addSystem(new PlayerControlSystem());
    const camera = world.createEntity('camera');
    keys = world.createComponent(Input3DComponent, {}) as Input3DComponent;
    for (const component of [
      world.createComponent(Camera3DComponent, { target: [0, 0, 1] }),
      world.createComponent(Transform3DComponent, { position: [0, 0, 0] }),
      world.createComponent(ActiveCameraTag, {}),
      keys,
    ]) {
      camera.addComponent(component);
    }
    world.addEntity(camera);
    const character = world.createEntity('object');
    intent = world.createComponent(MoveIntentComponent, {}) as MoveIntentComponent;
    character.addComponent(world.createComponent(PlayerControlComponent, {}));
    character.addComponent(intent);
    world.addEntity(character);
  });

  it('asks a dodge for a Shift press let go before the frame saw it held', async () => {
    keys.setState({ forward: true });
    await world.updateRender(1 / 60);
    keys.addPress('sprint');
    await world.updateRender(1 / 60);
    expect(intent.dodge).toBe(true);
    expect(intent.gait).toBe('run');
  });

  it('asks once per press, and sprints while Shift is held', async () => {
    keys.setState({ forward: true, sprint: true });
    keys.addPress('sprint');
    await world.updateRender(1 / 60);
    expect(intent.dodge).toBe(true);
    expect(intent.gait).toBe('sprint');
    intent.dodge = false;
    await world.updateRender(1 / 60);
    expect(intent.dodge).toBe(false);
    expect(intent.gait).toBe('sprint');
  });

  it('toggles walking with a press of the walk key', async () => {
    keys.setState({ forward: true });
    await world.updateRender(1 / 60);
    expect(intent.gait).toBe('run');
    keys.addPress('walk');
    await world.updateRender(1 / 60);
    expect(intent.gait).toBe('walk');
    await world.updateRender(1 / 60);
    expect(intent.gait).toBe('walk');
    keys.addPress('walk');
    await world.updateRender(1 / 60);
    expect(intent.gait).toBe('run');
  });

  it('drops the presses made while no one is controlled', async () => {
    world.removeEntity(world.getEntitiesWithComponents([PlayerControlComponent])[0]);
    keys.addPress('click');
    await world.updateRender(1 / 60);
    const character = world.createEntity('object');
    character.addComponent(world.createComponent(PlayerControlComponent, {}));
    character.addComponent(intent);
    world.addEntity(character);
    await world.updateRender(1 / 60);
    expect(intent.attack).toBe(false);
  });
});
