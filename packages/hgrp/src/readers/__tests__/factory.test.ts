import { FactoryWorld } from '@factory/world';
import { describe, expect, it } from 'vitest';

import type { HGRPFactoryBuilding, HGRPFactoryCatalog } from '../../formats/factory';
import { readFactoryRules } from '../factory';

const machine = (unit: string): HGRPFactoryBuilding => ({
  name: unit,
  type: 6,
  category: 'basic_machine',
  footprint: [3, 3],
  inputs: [0, 1, 2].map((x) => ({ cell: [x, 2], dir: 2 })),
  outputs: [0, 1, 2].map((x) => ({ cell: [x, 0], dir: 2 })),
  pipeInputs: [],
  pipeOutputs: [],
  power: 5,
  needPower: true,
  unit,
  base: { logistic: 'base_l', plain: 'base_p' },
});

const catalog: HGRPFactoryCatalog = {
  schemaVersion: 1,
  iconAtlas: { file: 'icons/items.png', cell: 128, columns: 25 },
  units: {},
  lights: [],
  materials: {},
  buildings: {
    miner: { ...machine('miner'), inputs: [] },
    furnace: machine('furnace'),
    chest: { ...machine('chest'), outputs: [] },
    lamp: machine('lamp'),
    pump: {
      ...machine('pump'),
      inputs: [],
      outputs: [],
      pipeOutputs: [{ cell: [1, 0], dir: 2 }],
    },
    washer: { ...machine('washer'), pipeInputs: [{ cell: [2, 1], dir: 3 }] },
    tank: {
      ...machine('tank'),
      inputs: [],
      outputs: [],
      pipeInputs: [{ cell: [1, 2], dir: 2 }],
      pipeOutputs: [{ cell: [1, 0], dir: 2 }],
    },
    hub: { ...machine('hub'), type: 1, power: 0, inputs: [], outputs: [] },
    pole: { ...machine('pole'), type: 23, footprint: [1, 1], power: 0, inputs: [], outputs: [] },
    station: { ...machine('station'), type: 3, power: 0, outputs: [] },
    unloader: {
      ...machine('unloader'),
      type: 11,
      footprint: [3, 1],
      inputs: [],
      outputs: [{ cell: [1, 0], dir: 2 }],
    },
  },
  crafters: {
    furnace: {
      modes: [
        { mode: 'normal', group: 'g_furnace' },
        { mode: 'liquid', group: 'g_furnace_wet' },
      ],
    },
    washer: { modes: [{ mode: 'liquid', group: 'g_furnace_wet' }] },
  },
  recipes: {
    smelt_b: {
      machine: 'furnace',
      group: 'g_furnace',
      inputs: [{ item: 'ore', count: 1 }],
      outputs: [{ item: 'ingot', count: 1 }],
      totalProgress: 12000,
      progressRound: 2,
      sort: 2,
    },
    smelt_a: {
      machine: 'furnace',
      group: 'g_furnace',
      inputs: [{ item: 'dust', count: 1 }],
      outputs: [{ item: 'ingot', count: 1 }],
      totalProgress: 12000,
      progressRound: 2,
      sort: 1,
    },
    wash: {
      machine: 'furnace',
      group: 'g_furnace_wet',
      inputs: [
        { item: 'ore', count: 1 },
        { item: 'water', count: 1 },
      ],
      outputs: [{ item: 'ingot', count: 1 }],
      totalProgress: 12000,
      progressRound: 2,
      sort: 3,
    },
  },
  miners: { miner: { msPerRound: 3000, mineCell: [1, 1], yields: [{ item: 'ore', count: 1 }] } },
  pumps: { pump: { msPerRound: 1000, liquids: ['water'] } },
  power: {
    poles: { pole: { cover: [10, 10], reach: 30 } },
    stations: { station: { msPerRound: 1000, power: 150 } },
    fuels: { ore: { power: 50, rounds: 8, energy: 48000 } },
    hubs: { hub: { generate: 200 } },
  },
  storages: { chest: { capacity: 6, msTransfer: 10000 } },
  tanks: { tank: { capacity: 500 } },
  belt: { msPerRound: 2000, pieces: { straight: 'b', left: 'l', right: 'r', inside: 'i' } },
  pipe: { msPerRound: 500, volume: 1, height: 3, pieces: { straight: 's', support: 'p' } },
  cargo: 'cube',
  items: {
    ore: { name: 'ore', stackLimit: 50, phase: 1 },
    dust: { name: 'dust', stackLimit: 50, phase: 1 },
    ingot: { name: 'ingot', stackLimit: 50, phase: 1 },
    water: { name: 'water', stackLimit: 50, phase: 2 },
  },
};

describe('readFactoryRules', () => {
  const rules = readFactoryRules(catalog, { power: true });

  it('takes every building with an item role, and only those', () => {
    expect([...rules.buildings.keys()].sort()).toEqual([
      'chest',
      'furnace',
      'hub',
      'miner',
      'pole',
      'pump',
      'station',
      'tank',
      'unloader',
      'washer',
    ]);
    expect(rules.buildings.get('unloader')!.role).toEqual({ kind: 'depot' });
    expect(rules.buildings.get('chest')!.role).toEqual({ kind: 'storage', slots: 6 });
    expect(rules.buildings.get('pump')!.role).toEqual({
      kind: 'miner',
      periodMs: 1000,
      yields: [{ item: 'water', count: 1 }],
    });
  });

  it('gives storage boxes, miners and pumps the transfer component, miners no belt ports', () => {
    expect(rules.buildings.get('chest')!.transfer).toEqual({ periodMs: 10000 });
    expect(rules.buildings.get('miner')!.transfer).toEqual({ periodMs: 3000 });
    expect(rules.buildings.get('pump')!.transfer).toEqual({ periodMs: 1000 });
    expect(rules.buildings.get('furnace')!.transfer).toBeUndefined();
    expect(rules.buildings.get('miner')!.outputs).toEqual([]);
  });

  it('gives power: stations burn the fuels, poles join grids, hubs supply', () => {
    expect(rules.buildings.get('station')!.role).toEqual({
      kind: 'generator',
      fuels: [{ item: 'ore', power: 50, burnMs: 8000 }],
    });
    expect(rules.buildings.get('pole')!.role).toBeUndefined();
    expect(rules.buildings.get('pole')!.pole).toEqual({ reach: 30, cover: [10, 10] });
    expect(rules.buildings.get('hub')!.power).toEqual({ supply: 200 });
    expect(rules.buildings.get('furnace')!.power).toEqual({ use: 5 });
    expect(rules.buildings.get('station')!.power).toBeUndefined();
  });

  it('gives a crafter the belt-borne recipes of its modes, in table order', () => {
    const furnace = rules.buildings.get('furnace')!;
    expect(furnace.role).toEqual({ kind: 'crafter', recipes: ['smelt_a', 'smelt_b'] });
    expect(rules.recipes.get('smelt_b')!.durationMs).toBe(2000);
    expect(rules.items.get('water')!.solid).toBe(false);
  });

  it('gives fluids pipe ports: pump outputs, fluid recipes, tanks of one slot', () => {
    expect(rules.buildings.get('pump')!.outputs).toEqual([{ cell: [1, 0], dir: 2, pipe: true }]);
    const washer = rules.buildings.get('washer')!;
    expect(washer.role).toEqual({ kind: 'crafter', recipes: ['wash'] });
    expect(washer.inputs.filter((p) => p.pipe)).toEqual([{ cell: [2, 1], dir: 3, pipe: true }]);
    expect(rules.buildings.get('tank')!.role).toEqual({
      kind: 'storage',
      slots: 1,
      slotLimit: 500,
    });
    expect(rules.buildings.get('tank')!.transfer).toBeUndefined();
    expect(rules.pipe).toEqual({ msPerCell: 500 });
  });

  it('leaves power out unless asked: no station or pole, nothing draws or gives', () => {
    const unpowered = readFactoryRules(catalog);
    expect(unpowered.buildings.has('station')).toBe(false);
    expect(unpowered.buildings.has('pole')).toBe(false);
    expect([...unpowered.buildings.values()].every((b) => b.power === undefined)).toBe(true);
  });

  it('runs a miner through the depot, a powered furnace and a chest', () => {
    const world = new FactoryWorld(rules, { tickMs: 50 });
    world.layout.place('miner', { x: 10, z: 0 }, 0);
    world.layout.place('hub', { x: 10, z: -6 }, 0);
    world.layout.place('pole', { x: 5, z: -3 }, 0);
    const door = world.layout.place('unloader', { x: 0, z: 4 }, 0);
    world.layout.setOutputItem(door, 0, 'ore');
    world.layout.placeBelt([{ x: 1, z: 3 }], { start: 2, end: 2 });
    world.layout.place('furnace', { x: 0, z: 0 }, 0);
    world.layout.placeBelt([-1, -2, -3].map((z) => ({ x: 1, z })));
    const chest = world.layout.place('chest', { x: 0, z: -6 }, 0);
    for (let i = 0; i < 60 * 20; i++) world.step();
    // Miner every 3 s → about 20 in a minute, less the line's fill time; the chest sends its
    // ingots on into the depot
    const ingots =
      (world.contents(chest).get('ingot') ?? 0) + (world.depotContents().get('ingot') ?? 0);
    expect(ingots).toBeGreaterThan(12);
  });
});
