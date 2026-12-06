import { SystemPriorities } from '../../../constants/systemPriorities';
import { System } from '../System';
import type { SystemClock, SystemType } from '../types';
import { World } from '../World';
import { beforeEach, describe, expect, it } from 'vitest';

class Recorder extends System {
  readonly steps: number[] = [];

  constructor(name: string, systemType: SystemType, clock?: SystemClock) {
    super(name, SystemPriorities.ANIMATION, systemType, { clock });
  }

  update(deltaTime: number): void {
    this.steps.push(deltaTime);
  }
}

describe('World time stop', () => {
  let world: World;

  beforeEach(() => {
    Reflect.set(World, 'instance', undefined);
    world = new World();
  });

  it('runs no simulation system while time is stopped, and every presentation system', async () => {
    const simulation = new Recorder('simulation', 'render');
    const camera = new Recorder('camera', 'render', 'presentation');
    const input = new Recorder('input', 'logic', 'presentation');
    const logic = new Recorder('logic', 'logic');
    for (const system of [simulation, camera, input, logic]) world.addSystem(system);

    world.setTimeStopped(true);
    await world.update(0.016);
    expect(simulation.steps).toEqual([]);
    expect(logic.steps).toEqual([]);
    expect(camera.steps).toEqual([0.016]);
    expect(input.steps).toEqual([0.016]);

    world.setTimeStopped(false);
    await world.update(0.02);
    expect(simulation.steps).toEqual([0.02]);
    expect(logic.steps).toEqual([0.02]);
  });

  it('keeps simulation time still while stopped', async () => {
    await world.updateRender(0.5);
    world.setTimeStopped(true);
    await world.updateRender(0.25);
    expect(world.simulationTime).toBe(0.5);
    world.setTimeStopped(false);
    await world.updateRender(0.25);
    expect(world.simulationTime).toBe(0.75);
  });

  it('scales every simulation step by the time scale, and no presentation step', async () => {
    const simulation = new Recorder('simulation', 'render');
    const camera = new Recorder('camera', 'render', 'presentation');
    const logic = new Recorder('logic', 'logic');
    for (const system of [simulation, camera, logic]) world.addSystem(system);

    world.setTimeScale(0.25);
    await world.update(0.02);
    expect(simulation.steps).toEqual([0.005]);
    expect(logic.steps).toEqual([0.005]);
    expect(camera.steps).toEqual([0.02]);
    expect(world.simulationTime).toBeCloseTo(0.005);
    expect(world.simulationStep(0.02)).toBeCloseTo(0.005);

    world.setTimeStopped(true);
    expect(world.simulationStep(0.02)).toBe(0);
  });

  it('refuses a time scale that is not a positive number', () => {
    expect(() => world.setTimeScale(0)).toThrow(RangeError);
    expect(() => world.setTimeScale(Number.NaN)).toThrow(RangeError);
    expect(world.getTimeScale()).toBe(1);
  });
});
