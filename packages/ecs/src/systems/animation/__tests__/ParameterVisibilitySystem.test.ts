import { beforeEach, describe, expect, it } from 'vitest';
import { AnimCurvesComponent } from '../../../components/rendering/AnimCurvesComponent';
import { ParameterVisibilityComponent } from '../../../components/rendering/ParameterVisibilityComponent';
import { VisibilityParentComponent } from '../../../components/rendering/VisibilityParentComponent';
import { WebGPU3DRenderComponent } from '../../../components/rendering/render/WebGPU3DRenderComponent';
import { Entity } from '../../../core/ecs/Entity';
import { World } from '../../../core/ecs/World';
import { isDrawn } from '../../rendering/visibility';
import { ParameterVisibilitySystem } from '../ParameterVisibilitySystem';

const HIDE = 11;

describe('ParameterVisibilitySystem', () => {
  let world: World;
  let host: Entity;
  let curves: AnimCurvesComponent;
  let render: WebGPU3DRenderComponent;

  beforeEach(() => {
    (World as unknown as { instance: World | null }).instance = null;
    world = new World();
    world.addSystem(new ParameterVisibilitySystem());
    host = world.createEntity('object');
    render = world.createComponent(WebGPU3DRenderComponent, {
      visible: true,
    }) as WebGPU3DRenderComponent;
    host.addComponent(render);
    curves = world.createComponent(AnimCurvesComponent, {}) as AnimCurvesComponent;
    host.addComponent(curves);
    // A prop hidden by HIDE (instances 0, 1), one it carries that no curve drives (instance 2)
    host.addComponent(
      world.createComponent(ParameterVisibilityComponent, {
        bindings: [
          { instances: [0, 1], parameter: HIDE },
          { instances: [2], parameter: null, host: 0 },
        ],
        hiddenFrom: 0.1,
      }),
    );
    world.addEntity(host);
  });

  const instances = () => [0, 1, 2].map((i) => render.isInstanceVisible(i));

  it('shows a part while its curve is below the threshold, or absent', async () => {
    await world.updateRender(1 / 60);
    expect(instances()).toEqual([true, true, true]);
    curves.values.set(HIDE, 0.05);
    await world.updateRender(1 / 60);
    expect(instances()).toEqual([true, true, true]);
  });

  it('hides a part from the threshold, and what it carries with it', async () => {
    curves.values.set(HIDE, 0.1);
    await world.updateRender(1 / 60);
    expect(instances()).toEqual([false, false, false]);
  });

  it('draws an entity hanging on a part only while the part shows', async () => {
    const weapon = world.createEntity('object');
    weapon.addComponent(world.createComponent(WebGPU3DRenderComponent, { visible: true }));
    weapon.addComponent(
      world.createComponent(VisibilityParentComponent, { parent: host.id, part: 1 }),
    );
    world.addEntity(weapon);
    await world.updateRender(1 / 60);
    expect(isDrawn(world, weapon)).toBe(true);
    curves.values.set(HIDE, 1);
    await world.updateRender(1 / 60);
    expect(isDrawn(world, weapon)).toBe(false);
  });

  it('hides every part outside the Animator states when gated on them', async () => {
    host.getComponent<ParameterVisibilityComponent>(
      ParameterVisibilityComponent.componentName,
    ).animatorStatesOnly = true;
    await world.updateRender(1 / 60);
    expect(instances()).toEqual([false, false, false]);
  });
});
