import { describe, expect, it } from 'vitest';

import { cellKey } from '../grid';
import { beltRun, centredOrigin, connectPorts, freePath } from '../placement';
import { FactoryWorld } from '../world';
import { rules } from './fixtures';

describe('factory placement', () => {
  it('centres a footprint on the pointer cell', () => {
    expect(centredOrigin(rules.buildings.get('furnace')!, { x: 5, z: 5 }, 1)).toEqual({
      x: 4,
      z: 4,
    });
  });

  it('lays a run along x, then z, joining the port it starts beside', () => {
    const world = new FactoryWorld(rules, { tickMs: 50 });
    const miner = world.layout.buildings.get(world.layout.place('miner', { x: 0, z: 0 }, 0))!;
    const port = world.layout.outputPorts(miner)[0];
    const start = { x: port.x, z: port.z - 1 };
    const run = beltRun(world.layout, start, { x: start.x + 3, z: start.z - 2 }, 'belt');
    expect(run.path).toHaveLength(6);
    expect(run.path[3]).toEqual({ x: start.x + 3, z: start.z });
    expect(run.ends.start).toBe(port.dir);
  });

  it('routes around what stands in the way', () => {
    const world = new FactoryWorld(rules, { tickMs: 50 });
    world.layout.place('chest', { x: -1, z: 3 }, 0);
    const path = freePath(world.layout, { x: 0, z: 0 }, { x: 0, z: 8 })!;
    expect(path.length).toBeGreaterThan(9);
    expect(path.some((c) => world.layout.occupantAt(c))).toBe(false);
  });

  it('connects an output port to an input port with a working belt', () => {
    const world = new FactoryWorld(rules, { tickMs: 50 });
    const { layout } = world;
    const miner = layout.buildings.get(layout.place('miner', { x: 10, z: 10 }, 0))!;
    const furnace = layout.buildings.get(layout.place('furnace', { x: 4, z: 0 }, 0))!;
    expect(connectPorts(layout, layout.outputPorts(miner)[1], layout.inputPorts(furnace)[1])).toBe(
      true,
    );
    expect(layout.belts.has(cellKey(11, 9))).toBe(true);
    for (let i = 0; i < 400; i++) world.step();
    expect(world.contents(furnace.handle).get('ore') ?? 0).toBeGreaterThan(0);
  });
});
