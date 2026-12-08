import { describe, expect, it } from 'vitest';

import { type Cell } from '../grid';
import { FactoryWorld } from '../world';
import { rules } from './fixtures';

const TICK = 50;
const steps = (world: FactoryWorld, n: number) => {
  for (let i = 0; i < n; i++) world.step();
};
const column = (x: number, fromZ: number, toZ: number): Cell[] => {
  const cells: Cell[] = [];
  for (let z = fromZ; z >= toZ; z--) cells.push({ x, z });
  return cells;
};

function smeltLine(): FactoryWorld {
  const world = new FactoryWorld(rules, { tickMs: TICK });
  world.layout.place('miner', { x: 10, z: 10 }, 0);
  world.layout.placeBelt(column(11, 9, 3));
  world.layout.place('furnace', { x: 10, z: 0 }, 0);
  world.layout.placeBelt(column(11, -1, -7));
  world.layout.place('chest', { x: 10, z: -10 }, 0);
  return world;
}

describe('FactoryWorld save', () => {
  it('loads into a world that runs on exactly as the saved one', () => {
    const world = smeltLine();
    steps(world, 400);
    const loaded = FactoryWorld.load(
      rules,
      { tickMs: TICK },
      JSON.parse(JSON.stringify(world.save())),
    );
    expect(loaded.state.tick).toBe(world.state.tick);
    expect(loaded.state.lineItems).toEqual(world.state.lineItems);
    expect(loaded.state.progress).toEqual(world.state.progress);
    steps(world, 400);
    steps(loaded, 400);
    // The belt ring buffers start over at 0, so the worlds compare as saves
    expect(loaded.save()).toEqual(world.save());
    expect(loaded.state.status).toEqual(world.state.status);
  });

  it('keeps edits and pins made since the last sync, and drops what the rules lack', () => {
    const world = smeltLine();
    steps(world, 10);
    const kiln = world.layout.place('kiln', { x: 20, z: 0 }, 1);
    world.setRecipe(kiln, 'smelt');
    const save = world.save();
    const loaded = FactoryWorld.load(
      rules,
      { tickMs: TICK },
      {
        ...save,
        buildings: [...save.buildings, { ...save.buildings[0], id: 'gone', x: 40 }],
      },
    );
    expect(loaded.layout.buildings.size).toBe(4);
    const index = loaded.graph.buildings.findIndex((b) => b.def.id === 'kiln');
    expect(loaded.graph.recipes[loaded.state.pinnedRecipe[index]]).toBe('smelt');
  });
});

describe('FactoryWorld item moves', () => {
  it('gives items to the depot at the next sync, up to its limit', () => {
    const world = smeltLine();
    world.give('ore', 5);
    expect(world.dirty).toBe(true);
    world.sync();
    expect(world.depotContents().get('ore')).toBe(5);
    world.give('ore', rules.depotLimit);
    world.sync();
    expect(world.depotContents().get('ore')).toBe(rules.depotLimit);
  });

  it('fills an input slot from the depot and collects an output slot into it', () => {
    // A furnace alone: its ingots stay in its output slot
    const world = new FactoryWorld(rules, { tickMs: TICK });
    const furnace = world.layout.buildings.get(world.layout.place('furnace', { x: 0, z: 0 }, 0))!;
    world.give('ore', 30);
    // The furnace's slot 0 is its ore input; it takes a stack (10) of the 30
    world.fill(furnace.handle, 0, 1000);
    world.sync();
    expect(world.contents(furnace.handle).get('ore')).toBe(10);
    expect(world.depotContents().get('ore')).toBe(20);
    steps(world, 200);
    const ingots = world.contents(furnace.handle).get('ingot') ?? 0;
    expect(ingots).toBeGreaterThan(0);
    const b = world.buildingIndex(furnace.handle);
    world.collect(furnace.handle, world.graph.inSlotCount[b]);
    world.sync();
    expect(world.contents(furnace.handle).get('ingot')).toBeUndefined();
    expect(world.depotContents().get('ingot')).toBe(ingots);
  });
});
