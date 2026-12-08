import type { BuildingDef, FactoryRules, ItemDef, RecipeDef } from '../rules';

// A small content set in the shape the game data compiles to: 3 x 3 machines with three item
// inputs on their back row and three outputs on their front row, flowing toward -z.
const back = [0, 1, 2].map((x) => ({ cell: [x, 2] as const, dir: 2 as const }));
const front = [0, 1, 2].map((x) => ({ cell: [x, 0] as const, dir: 2 as const }));

const buildings: BuildingDef[] = [
  {
    id: 'miner',
    footprint: [3, 3],
    inputs: [],
    outputs: front,
    role: { kind: 'miner', periodMs: 2000, mineCell: [1, 1], yields: [{ item: 'ore', count: 1 }] },
  },
  {
    id: 'furnace',
    footprint: [3, 3],
    inputs: back,
    outputs: front,
    role: { kind: 'crafter', recipes: ['smelt', 'bake'] },
  },
  {
    id: 'press',
    footprint: [3, 3],
    inputs: back,
    outputs: front,
    role: { kind: 'crafter', recipes: ['press'] },
  },
  {
    id: 'chest',
    footprint: [3, 3],
    inputs: back,
    outputs: [],
    role: { kind: 'storage', slots: 2 },
  },
];

const recipes: RecipeDef[] = [
  {
    id: 'smelt',
    inputs: [{ item: 'ore', count: 1 }],
    outputs: [{ item: 'ingot', count: 1 }],
    durationMs: 2000,
  },
  {
    id: 'bake',
    inputs: [{ item: 'clay', count: 1 }],
    outputs: [{ item: 'brick', count: 1 }],
    durationMs: 2000,
  },
  {
    id: 'press',
    inputs: [{ item: 'ingot', count: 2 }],
    outputs: [{ item: 'plate', count: 1 }],
    durationMs: 2000,
  },
];

const items: ItemDef[] = ['ore', 'ingot', 'clay', 'brick', 'plate'].map((id) => ({
  id,
  stackLimit: 10,
}));

export const rules: FactoryRules = {
  buildings: new Map(buildings.map((b) => [b.id, b])),
  recipes: new Map(recipes.map((r) => [r.id, r])),
  items: new Map(items.map((i) => [i.id, i])),
  belt: { msPerCell: 1000 },
};
