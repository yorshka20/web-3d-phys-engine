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
    pump: { ...machine('pump'), inputs: [], outputs: [] },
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
  storages: { chest: { capacity: 6 } },
  belt: { msPerRound: 2000, pieces: { straight: 'b', left: 'l', right: 'r', inside: 'i' } },
  cargo: 'cube',
  items: {
    ore: { name: 'ore', stackLimit: 50, phase: 1 },
    dust: { name: 'dust', stackLimit: 50, phase: 1 },
    ingot: { name: 'ingot', stackLimit: 50, phase: 1 },
    water: { name: 'water', stackLimit: 50, phase: 2 },
  },
};

describe('readFactoryRules', () => {
  const rules = readFactoryRules(catalog);

  it('takes every building with an item role, and only those', () => {
    expect([...rules.buildings.keys()].sort()).toEqual([
      'chest',
      'furnace',
      'miner',
      'pump',
      'unloader',
    ]);
    expect(rules.buildings.get('unloader')!.role).toEqual({ kind: 'depot' });
    expect(rules.buildings.get('pump')!.role).toEqual({
      kind: 'miner',
      periodMs: 1000,
      yields: [{ item: 'water', count: 1 }],
    });
  });

  it('gives a crafter the belt-borne recipes of its modes, in table order', () => {
    const furnace = rules.buildings.get('furnace')!;
    expect(furnace.role).toEqual({ kind: 'crafter', recipes: ['smelt_a', 'smelt_b'] });
    expect(rules.recipes.get('smelt_b')!.durationMs).toBe(2000);
    expect(rules.items.get('water')!.solid).toBe(false);
  });

  it('runs a miner, furnace and chest line', () => {
    const world = new FactoryWorld(rules, { tickMs: 50 });
    world.layout.place('miner', { x: 0, z: 10 }, 0);
    world.layout.placeBelt([9, 8, 7, 6, 5, 4, 3].map((z) => ({ x: 1, z })));
    world.layout.place('furnace', { x: 0, z: 0 }, 0);
    world.layout.placeBelt([-1, -2, -3].map((z) => ({ x: 1, z })));
    const chest = world.layout.place('chest', { x: 0, z: -6 }, 0);
    for (let i = 0; i < 60 * 20; i++) world.step();
    // Miner every 3 s → about 20 in a minute, less the line's fill time
    expect(world.contents(chest).get('ingot')).toBeGreaterThan(12);
  });
});
