import { describe, expect, it } from 'vitest';

import { type Cell } from '../grid';
import { inspectBuilding } from '../inspect';
import { STATUS_BLOCKED, STATUS_IDLE, STATUS_UNPOWERED } from '../state';
import { FactoryWorld } from '../world';
import { rules } from './fixtures';

const TICK = 50;
const seconds = (world: FactoryWorld, s: number) => {
  for (let i = 0; i < (s * 1000) / TICK; i++) world.step();
};
const column = (x: number, fromZ: number, toZ: number): Cell[] => {
  const cells: Cell[] = [];
  for (let z = fromZ; fromZ >= toZ ? z >= toZ : z <= toZ; z += fromZ >= toZ ? -1 : 1)
    cells.push({ x, z });
  return cells;
};

/** Miner at z 10..12 → belt down x=11 → furnace at z 0..2 → belt → chest at z -10..-8. */
function smeltLine(): { world: FactoryWorld; miner: number; furnace: number; chest: number } {
  const world = new FactoryWorld(rules, { tickMs: TICK });
  const miner = world.layout.place('miner', { x: 10, z: 10 }, 0);
  world.layout.placeBelt(column(11, 9, 3));
  const furnace = world.layout.place('furnace', { x: 10, z: 0 }, 0);
  world.layout.placeBelt(column(11, -1, -7));
  const chest = world.layout.place('chest', { x: 10, z: -10 }, 0);
  return { world, miner, furnace, chest };
}

describe('FactoryWorld', () => {
  it('compiles belts into lines and links them to ports', () => {
    const { world } = smeltLine();
    world.sync();
    expect(world.graph.lineCount).toBe(2);
    expect(Array.from(world.graph.lineCellCount)).toEqual([7, 7]);
    // miner → line 0 → furnace → line 1 → chest; the miner has no transfer, so no depot link
    expect(world.graph.linkCount).toBe(4);
  });

  it('carries ore through the furnace into the chest at the miner rate', () => {
    const { world, chest, furnace } = smeltLine();
    seconds(world, 30);
    const ingots = world.contents(chest).get('ingot') ?? 0;
    // One ore per 2 s; the first ingot needs about 20 s of mining, travel and smelting.
    expect(ingots).toBeGreaterThanOrEqual(5);
    expect(ingots).toBeLessThanOrEqual(15);
    // Ten seconds later exactly five more: the steady rate is the miner's.
    seconds(world, 10);
    expect(world.contents(chest).get('ingot')).toBe(ingots + 5);
    expect(world.state.status[world.buildingIndex(furnace)]).not.toBe(STATUS_BLOCKED);
  });

  it('reads a building out of the graph and state for inspection', () => {
    const { world, furnace } = smeltLine();
    expect(inspectBuilding(world, furnace)).toBeUndefined();
    seconds(world, 30);
    const inspection = inspectBuilding(world, furnace)!;
    expect(inspection.building).toBe('furnace');
    expect(inspection.role).toBe('crafter');
    expect(inspection.slots.length).toBeGreaterThan(0);
    expect(inspection.outputs.every((port) => port.choices.length > 0)).toBe(true);
    expect(inspection.progress).toBeGreaterThanOrEqual(0);
    expect(inspection.progress).toBeLessThanOrEqual(1);
  });

  it('is deterministic', () => {
    const a = smeltLine();
    const b = smeltLine();
    seconds(a.world, 30);
    seconds(b.world, 30);
    expect(a.world.state.itemPos).toEqual(b.world.state.itemPos);
    expect(a.world.state.slotCount).toEqual(b.world.state.slotCount);
  });

  it('backs up to the miner when the chest is full', () => {
    const { world, miner, furnace } = smeltLine();
    seconds(world, 300);
    // chest holds 2 x 10 ingots; the furnace output fills, then the belts, then the miner's
    expect(world.contents(world.graph.buildings.at(-1)!.handle).get('ingot')).toBe(20);
    expect(world.state.status[world.buildingIndex(furnace)]).toBe(STATUS_BLOCKED);
    expect(world.state.status[world.buildingIndex(miner)]).toBe(STATUS_BLOCKED);
    expect(world.depotContents().size).toBe(0);
  });

  it('gives any building with the transfer component a way into the depot', () => {
    const world = new FactoryWorld(rules, { tickMs: TICK });
    world.layout.place('pump', { x: 20, z: 0 }, 0);
    const washer = world.layout.place('washer', { x: 30, z: 0 }, 0);
    // The washer's ore leaves only by its transfer, every 2 s with its mining period
    seconds(world, 20);
    expect(world.depotContents().get('ore')).toBe(10);
    expect(world.contents(washer).get('ore')).toBeUndefined();
    // A crafter with the component: the depot's ore through a kiln, its ingots back every 4 s
    const unloader = world.layout.place('unloader', { x: 0, z: 10 }, 0);
    world.layout.setOutputItem(unloader, 0, 'ore');
    world.layout.placeBelt(column(1, 9, 3));
    const kiln = world.layout.place('kiln', { x: 0, z: 0 }, 0);
    seconds(world, 60);
    expect(world.depotContents().get('ingot')).toBeGreaterThan(10);
    expect(world.contents(kiln).get('ingot') ?? 0).toBeLessThanOrEqual(2);
  });

  it('keeps belt items and buffers across an edit', () => {
    const { world, chest } = smeltLine();
    seconds(world, 20);
    const items = world.state.lineItems.reduce((a, b) => a + b, 0);
    const stored = world.contents(chest).get('ingot');
    const depot = world.depotContents().get('ore');
    world.layout.place('chest', { x: 50, z: 50 }, 0); // unrelated edit, forces a recompile
    world.sync();
    expect(world.state.lineItems.reduce((a, b) => a + b, 0)).toBe(items);
    expect(world.contents(chest).get('ingot')).toBe(stored);
    expect(world.depotContents().get('ore')).toBe(depot);
  });

  it('crafts with a pinned recipe only', () => {
    const { world, furnace, chest } = smeltLine();
    world.setRecipe(furnace, 'bake');
    seconds(world, 30);
    expect(world.contents(chest).get('ingot')).toBeUndefined();
    world.setRecipe(furnace, null);
    seconds(world, 30);
    expect(world.contents(chest).get('ingot')).toBeGreaterThan(0);
  });

  it('rotates footprints and ports', () => {
    const world = new FactoryWorld(rules, { tickMs: TICK });
    // Rotated a quarter turn, the outputs face -x along the footprint's x = 0 column.
    world.layout.place('miner', { x: 0, z: 0 }, 1);
    world.layout.placeBelt([
      { x: -1, z: 1 },
      { x: -2, z: 1 },
      { x: -3, z: 1 },
    ]);
    seconds(world, 10);
    expect(world.state.lineItems[0]).toBeGreaterThan(0);
  });

  it('runs a belt loop', () => {
    const world = new FactoryWorld(rules, { tickMs: TICK });
    world.layout.place('miner', { x: 0, z: 0 }, 0);
    // A ring fed at (1, -1) by the miner's middle output.
    const ring: Cell[] = [
      { x: 1, z: -1 },
      { x: 1, z: -2 },
      { x: 2, z: -2 },
      { x: 3, z: -2 },
      { x: 3, z: -1 },
      { x: 4, z: -1 },
    ];
    world.layout.placeBelt(ring);
    seconds(world, 30);
    expect(world.state.lineItems.reduce((a, b) => a + b, 0)).toBeGreaterThan(0);
  });

  it('finds the ports a belt cell meets', () => {
    const { world } = smeltLine();
    // The miner's front row outputs toward -z; the furnace's back row takes items moving -z
    expect(world.layout.entryInto({ x: 11, z: 9 })).toBe(2);
    expect(world.layout.exitFrom({ x: 11, z: 3 })).toBe(2);
    expect(world.layout.entryInto({ x: 9, z: 9 })).toBeUndefined();
    expect(world.layout.exitFrom({ x: 12, z: 4 })).toBeUndefined();
  });

  it('runs belts and machines faster at a raised speed', () => {
    const { world } = smeltLine();
    world.sync();
    const { beltSpeed, recipeDuration, minerPeriod } = world.graph;
    world.speed = { belt: 2, craft: 4 };
    expect(world.dirty).toBe(true);
    world.sync();
    expect(world.graph.beltSpeed).toBe(beltSpeed * 2);
    expect(Array.from(world.graph.recipeDuration)).toEqual(
      Array.from(recipeDuration, (ms) => Math.round(ms / 4)),
    );
    expect(Array.from(world.graph.minerPeriod)).toEqual(
      Array.from(minerPeriod, (ms) => (ms > 0 ? Math.round(ms / 4) : ms)),
    );
  });

  it('extends a belt laid from either of its ends', () => {
    const world = new FactoryWorld(rules, { tickMs: TICK });
    const run = (x0: number, x1: number): Cell[] =>
      Array.from({ length: Math.abs(x1 - x0) + 1 }, (_, i) => ({
        x: x0 + i * Math.sign(x1 - x0),
        z: 0,
      }));
    world.layout.placeBelt(run(0, 2));
    // Past the tail, from the tail cell itself, and up to the head
    expect(world.layout.entryInto({ x: 3, z: 0 })).toBe(1);
    expect(world.layout.entryInto({ x: 2, z: 0 })).toBe(1);
    expect(world.layout.exitFrom({ x: -1, z: 0 })).toBe(1);
    const lay = (path: Cell[]) =>
      world.layout.placeBelt(path, {
        start: world.layout.entryInto(path[0]),
        end: world.layout.exitFrom(path[path.length - 1]),
      });
    lay([
      { x: 2, z: 0 },
      { x: 2, z: 1 },
    ]);
    lay(run(-2, -1));
    world.sync();
    expect(world.graph.lineCount).toBe(1);
    expect(world.graph.lineCellCount[0]).toBe(6);
  });

  it('turns a belt at its ends onto the ports it joins', () => {
    const world = new FactoryWorld(rules, { tickMs: TICK });
    // Leaves a port heading -z, runs +x, enters a port heading +z
    const belts = world.layout.planBelt(
      [
        { x: 0, z: 0 },
        { x: 1, z: 0 },
        { x: 2, z: 0 },
      ],
      { start: 2, end: 0 },
    );
    expect(belts?.map((b) => [b.inDir, b.outDir])).toEqual([
      [2, 1],
      [1, 1],
      [1, 0],
    ]);
    // A single cell takes the start's direction through, or the end's when there is no start
    expect(world.layout.planBelt([{ x: 0, z: 0 }], { start: 3 })?.[0]).toMatchObject({
      inDir: 3,
      outDir: 3,
    });
    expect(world.layout.planBelt([{ x: 0, z: 0 }], { end: 1 })?.[0]).toMatchObject({
      inDir: 1,
      outDir: 1,
    });
    // Cells that do not touch break the path
    expect(
      world.layout.planBelt([
        { x: 0, z: 0 },
        { x: 2, z: 0 },
      ]),
    ).toBeUndefined();
  });

  it('fills the depot from a lone miner up to its limit', () => {
    const world = new FactoryWorld(rules, { tickMs: TICK });
    world.layout.place('pump', { x: 0, z: 0 }, 0);
    seconds(world, 10);
    // 2 water per second, the first after a full period, sent in as a whole stack
    expect(world.depotContents().get('water')).toBe(20);
    seconds(world, 100);
    expect(world.depotContents().get('water')).toBe(100);
  });

  it('mines the chosen yield, taking what it consumes from the depot', () => {
    const world = new FactoryWorld(rules, { tickMs: TICK });
    const washer = world.layout.place('washer', { x: 0, z: 0 }, 0);
    world.layout.setMinedItem(washer, 'clay');
    seconds(world, 10);
    expect(world.depotContents().size).toBe(0);
    expect(world.state.status[world.buildingIndex(washer)]).toBe(STATUS_IDLE);
    world.layout.place('pump', { x: 10, z: 0 }, 0);
    seconds(world, 20);
    const depot = world.depotContents();
    expect(depot.get('clay')).toBeGreaterThan(0);
    expect(depot.get('ore')).toBeUndefined();
  });

  it('gives the chosen item from an unloader and takes belt items in at a loader', () => {
    const world = new FactoryWorld(rules, { tickMs: TICK });
    world.layout.place('pump', { x: 20, z: 0 }, 0);
    world.layout.place('washer', { x: 30, z: 0 }, 0); // ore into the depot
    const unloader = world.layout.place('unloader', { x: 0, z: 10 }, 0);
    world.layout.placeBelt(column(1, 9, 3));
    const chest = world.layout.place('chest', { x: 0, z: 0 }, 0);
    seconds(world, 20);
    expect(world.contents(chest).size).toBe(0);
    world.layout.setOutputItem(unloader, 0, 'ore');
    seconds(world, 20);
    expect(world.contents(chest).get('ore')).toBeGreaterThan(0);
    expect(() => world.layout.setOutputItem(unloader, 0, 'water')).toThrow();

    // chest → (nothing) ; a second line: unloader → belt → loader keeps the depot's ore
    const looped = new FactoryWorld(rules, { tickMs: TICK });
    looped.layout.place('pump', { x: 20, z: 0 }, 0);
    looped.layout.place('washer', { x: 30, z: 0 }, 0);
    const out = looped.layout.place('unloader', { x: 0, z: 10 }, 0);
    looped.layout.setOutputItem(out, 0, 'ore');
    looped.layout.placeBelt(column(1, 9, 3));
    looped.layout.place('loader', { x: 0, z: 2 }, 0);
    seconds(looped, 30);
    const onBelt = looped.state.lineItems[0];
    expect(onBelt).toBeGreaterThan(0);
    const mined = 30 / 2;
    expect((looped.depotContents().get('ore') ?? 0) + onBelt).toBe(mined);
  });

  it('sends a storage box into the depot every transfer period', () => {
    const world = new FactoryWorld(rules, { tickMs: TICK });
    world.layout.place('miner', { x: 0, z: 10 }, 0);
    world.layout.placeBelt(column(1, 9, 3));
    const box = world.layout.place('box', { x: 0, z: 0 }, 0);
    seconds(world, 9.95);
    // Ore arrives every 2 s from about 3 s in; nothing sent before the first 10 s
    const held = world.contents(box).get('ore')!;
    expect(held).toBeGreaterThan(0);
    expect(world.depotContents().get('ore')).toBeUndefined();
    seconds(world, 0.1);
    expect(world.contents(box).size).toBe(0);
    // What was held, and an ore that arrived while it was sent
    expect(world.depotContents().get('ore')).toBe(held + 1);
    seconds(world, 30);
    // Never more than one period's ore waits in the box
    expect(world.contents(box).get('ore') ?? 0).toBeLessThanOrEqual(6);
  });

  it('never turns a belt cell back on itself at its ends', () => {
    const world = new FactoryWorld(rules, { tickMs: TICK });
    // Moving +x, an exit toward -x and an entry from +x would reverse the end cells
    const belts = world.layout.planBelt(
      [
        { x: 0, z: 0 },
        { x: 1, z: 0 },
      ],
      { start: 3, end: 3 },
    )!;
    expect(belts.map((b) => [b.inDir, b.outDir])).toEqual([
      [1, 1],
      [1, 1],
    ]);
    const single = world.layout.planBelt([{ x: 0, z: 0 }], { start: 1, end: 3 })!;
    expect([single[0].inDir, single[0].outDir]).toEqual([1, 1]);
  });

  describe('fluids', () => {
    /** Well at z 10..12 → pipe down x=1 → tank at z 0..2. */
    function waterLine(): { world: FactoryWorld; well: number; tank: number } {
      const world = new FactoryWorld(rules, { tickMs: TICK });
      const well = world.layout.place('well', { x: 0, z: 10 }, 0);
      world.layout.placeBelt(column(1, 9, 3), {}, 'pipe');
      const tank = world.layout.place('tank', { x: 0, z: 0 }, 0);
      return { world, well, tank };
    }

    it('pumps water through a pipe into a tank at the pump rate', () => {
      const { world, tank } = waterLine();
      world.sync();
      expect(world.graph.lineCount).toBe(1);
      expect(world.graph.linePipe[0]).toBe(1);
      seconds(world, 20);
      // One unit a second, 3.5 s down the pipe; the pipe takes it before the transfer is due
      const water = world.contents(tank).get('water')!;
      expect(water).toBeGreaterThanOrEqual(15);
      expect(water).toBeLessThanOrEqual(18);
      expect(world.depotContents().get('water')).toBeUndefined();
    });

    it('fills a tank to its slot limit, then the pump transfers into the depot', () => {
      const { world, tank } = waterLine();
      seconds(world, 120);
      expect(world.contents(tank).get('water')).toBe(30);
      expect(world.depotContents().get('water')).toBeGreaterThan(0);
    });

    it('keeps belts and pipes apart', () => {
      const world = new FactoryWorld(rules, { tickMs: TICK });
      world.layout.place('tank', { x: 0, z: 0 }, 0);
      // A belt onto the tank's pipe port links to nothing, and a pipe cannot share its cells
      expect(world.layout.placeBelt(column(1, 9, 3))).toBe(true);
      expect(world.layout.placeBelt(column(1, 5, 3), {}, 'pipe')).toBe(false);
      world.sync();
      expect(world.graph.linkCount).toBe(0);
      expect(world.layout.exitFrom({ x: 1, z: 3 }, 'pipe')).toBe(2);
      expect(world.layout.exitFrom({ x: 1, z: 20 })).toBeUndefined();
    });

    it('crafts with fluids through its pipe ports and solids through its belt ports', () => {
      const world = new FactoryWorld(rules, { tickMs: TICK });
      const { layout } = world;
      layout.place('miner', { x: -2, z: 10 }, 0);
      layout.placeBelt(column(0, 9, 3));
      layout.place('well', { x: 1, z: 14 }, 0);
      layout.placeBelt([...column(2, 13, 4), { x: 1, z: 4 }, { x: 1, z: 3 }], {}, 'pipe');
      layout.place('mixer', { x: 0, z: 0 }, 0);
      layout.placeBelt(column(0, -1, -7));
      const chest = layout.place('chest', { x: -1, z: -10 }, 0);
      const sewer = [...column(1, -1, -4), { x: 2, z: -4 }, { x: 3, z: -4 }, { x: 4, z: -4 }];
      layout.placeBelt([...sewer, ...column(5, -4, -7)], {}, 'pipe');
      const tank = layout.place('tank', { x: 4, z: -10 }, 0);
      seconds(world, 60);
      // Two water and one ore a wash: the miner's ore every 2 s limits it
      const clay = world.contents(chest).get('clay')!;
      expect(clay).toBeGreaterThan(10);
      expect(world.contents(chest).get('sewage')).toBeUndefined();
      expect(world.contents(tank).get('sewage')).toBeGreaterThanOrEqual(clay - 1);
      expect(world.contents(tank).get('clay')).toBeUndefined();
    });
  });

  describe('power', () => {
    /** Miner → belt → smelter (draws 10) → belt → chest, as in smeltLine. */
    function poweredLine(): { world: FactoryWorld; smelter: number; chest: number } {
      const world = new FactoryWorld(rules, { tickMs: TICK });
      world.layout.place('miner', { x: 10, z: 10 }, 0);
      world.layout.placeBelt(column(11, 9, 3));
      const smelter = world.layout.place('smelter', { x: 10, z: 0 }, 0);
      world.layout.placeBelt(column(11, -1, -7));
      const chest = world.layout.place('chest', { x: 10, z: -10 }, 0);
      return { world, smelter, chest };
    }

    it('stops a machine that is in no grid', () => {
      const { world, smelter, chest } = poweredLine();
      world.layout.place('core', { x: 20, z: 0 }, 0);
      seconds(world, 30);
      expect(world.state.status[world.buildingIndex(smelter)]).toBe(STATUS_UNPOWERED);
      expect(world.contents(chest).size).toBe(0);
    });

    it('slows a short grid in proportion: a 5 supply runs a 10 draw at half speed', () => {
      const full = poweredLine();
      full.world.layout.place('core', { x: 14, z: 0 }, 0);
      full.world.layout.place('pole', { x: 13, z: 1 }, 0);
      full.world.layout.place('core', { x: 14, z: -3 }, 0); // two cores: 10 supply
      const half = poweredLine();
      half.world.layout.place('core', { x: 14, z: 0 }, 0);
      half.world.layout.place('pole', { x: 13, z: 1 }, 0);
      seconds(full.world, 60);
      seconds(half.world, 60);
      const fast = full.world.contents(full.chest).get('ingot')!;
      const slow = half.world.contents(half.chest).get('ingot')!;
      half.world.sync();
      expect(half.world.state.gridDemand[0]).toBe(10);
      expect(half.world.state.gridSupply[0]).toBe(5);
      // The miner (one ore / 2 s) limits the full grid; the half grid smelts one per 4 s
      expect(fast).toBeGreaterThan(slow);
      expect(slow).toBeGreaterThanOrEqual(10);
      expect(slow).toBeLessThanOrEqual(14);
    });

    it('joins far poles through relays', () => {
      const { world, smelter, chest } = poweredLine();
      world.layout.place('pole', { x: 13, z: 1 }, 0);
      world.layout.place('relay', { x: 30, z: 1 }, 0);
      world.layout.place('pole', { x: 45, z: 1 }, 0);
      world.layout.place('core', { x: 47, z: 0 }, 0);
      world.layout.place('core', { x: 47, z: 4 }, 0);
      world.sync();
      expect(world.graph.gridCount).toBe(1);
      expect(world.graph.gridOf[world.buildingIndex(smelter)]).toBe(0);
      seconds(world, 40);
      expect(world.contents(chest).get('ingot')).toBeGreaterThan(5);
    });

    it('burns fuel from its inputs only while the grid draws, one item per burn time', () => {
      const world = new FactoryWorld(rules, { tickMs: TICK });
      world.layout.place('miner', { x: 0, z: 10 }, 0);
      world.layout.placeBelt(column(1, 9, 3));
      const boiler = world.layout.place('boiler', { x: 0, z: 0 }, 0);
      world.layout.place('pole', { x: 3, z: 1 }, 0);
      seconds(world, 30);
      // No draw: the ore piles up in the boiler unburnt
      expect(world.state.fuel[world.buildingIndex(boiler)]).toBe(-1);
      expect(world.contents(boiler).get('ore')).toBeGreaterThan(5);

      const line = poweredLine();
      const { layout } = line.world;
      layout.place('miner', { x: 20, z: 10 }, 0);
      layout.placeBelt(column(21, 9, 3));
      const fired = layout.place('boiler', { x: 20, z: 0 }, 0);
      layout.place('pole', { x: 13, z: 1 }, 0);
      layout.place('pole', { x: 18, z: 1 }, 0);
      seconds(line.world, 60);
      const b = line.world.buildingIndex(fired);
      expect(line.world.state.fuel[b]).toBeGreaterThanOrEqual(0);
      expect(line.world.state.gridSupply[0]).toBe(20);
      // One ore per 4 s burnt of the miner's one per 2 s: the boiler's buffer fills
      expect(line.world.contents(fired).get('ore')).toBe(10);
      expect(line.world.contents(line.chest).get('ingot')).toBeGreaterThan(15);
    });
  });
});
