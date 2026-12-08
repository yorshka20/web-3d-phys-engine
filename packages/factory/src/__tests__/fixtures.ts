import type { BuildingDef, FactoryRules, ItemDef, RecipeDef } from '../rules';

// A small content set in the shape the game data compiles to: 3 x 3 machines with three item
// inputs on their back row and three outputs on their front row, flowing toward -z.
const back = [0, 1, 2].map((x) => ({ cell: [x, 2] as const, dir: 2 as const }));
const front = [0, 1, 2].map((x) => ({ cell: [x, 0] as const, dir: 2 as const }));
// Pipe ports: the middle of the back and front rows
const pipeIn = { cell: [1, 2] as const, dir: 2 as const, pipe: true };
const pipeOut = { cell: [1, 0] as const, dir: 2 as const, pipe: true };

const buildings: BuildingDef[] = [
  {
    id: 'miner',
    footprint: [3, 3],
    inputs: [],
    outputs: front,
    role: { kind: 'miner', periodMs: 2000, yields: [{ item: 'ore', count: 1 }] },
  },
  {
    id: 'pump',
    footprint: [3, 3],
    inputs: [],
    outputs: [],
    role: { kind: 'miner', periodMs: 1000, yields: [{ item: 'water', count: 2 }] },
    transfer: { periodMs: 1000 },
  },
  {
    id: 'well',
    footprint: [3, 3],
    inputs: [],
    outputs: [pipeOut],
    role: { kind: 'miner', periodMs: 1000, yields: [{ item: 'water', count: 1 }] },
    transfer: { periodMs: 1000 },
  },
  {
    id: 'tank',
    footprint: [3, 3],
    inputs: [pipeIn],
    outputs: [pipeOut],
    role: { kind: 'storage', slots: 1, slotLimit: 30 },
  },
  {
    // Ore on the belt port at the back's left, water through the pipe; clay out on the belt
    // port at the front's left, sewage through the pipe
    id: 'mixer',
    footprint: [3, 3],
    inputs: [back[0], pipeIn],
    outputs: [front[0], pipeOut],
    role: { kind: 'crafter', recipes: ['wash'] },
  },
  {
    id: 'washer',
    footprint: [3, 3],
    inputs: [],
    outputs: front,
    role: {
      kind: 'miner',
      periodMs: 2000,
      yields: [
        { item: 'ore', count: 1, consume: { item: 'water', count: 1 } },
        { item: 'clay', count: 1, consume: { item: 'water', count: 1 } },
      ],
    },
    transfer: { periodMs: 2000 },
  },
  {
    id: 'loader',
    footprint: [3, 1],
    inputs: [{ cell: [1, 0], dir: 2 }],
    outputs: [],
    role: { kind: 'depot' },
  },
  {
    id: 'unloader',
    footprint: [3, 1],
    inputs: [],
    outputs: [{ cell: [1, 0], dir: 2 }],
    role: { kind: 'depot' },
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
    id: 'kiln',
    footprint: [3, 3],
    inputs: back,
    outputs: [],
    role: { kind: 'crafter', recipes: ['smelt'] },
    transfer: { periodMs: 4000 },
  },
  {
    id: 'smelter',
    footprint: [3, 3],
    inputs: back,
    outputs: front,
    role: { kind: 'crafter', recipes: ['smelt'] },
    power: { use: 10 },
  },
  {
    id: 'boiler',
    footprint: [3, 3],
    inputs: back,
    outputs: [],
    role: { kind: 'generator', fuels: [{ item: 'ore', power: 20, burnMs: 4000 }] },
  },
  {
    id: 'core',
    footprint: [3, 3],
    inputs: [],
    outputs: [],
    role: { kind: 'depot' },
    power: { supply: 5 },
  },
  {
    id: 'pole',
    footprint: [1, 1],
    inputs: [],
    outputs: [],
    pole: { reach: 8, cover: [2, 2] },
  },
  { id: 'relay', footprint: [1, 1], inputs: [], outputs: [], pole: { reach: 20 } },
  {
    id: 'box',
    footprint: [3, 3],
    inputs: back,
    outputs: [],
    role: { kind: 'storage', slots: 2 },
    transfer: { periodMs: 10000 },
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
  {
    id: 'wash',
    inputs: [
      { item: 'ore', count: 1 },
      { item: 'water', count: 2 },
    ],
    outputs: [
      { item: 'clay', count: 1 },
      { item: 'sewage', count: 1 },
    ],
    durationMs: 1000,
  },
];

const items: ItemDef[] = [
  ...['ore', 'ingot', 'clay', 'brick', 'plate'].map((id) => ({ id, stackLimit: 10, solid: true })),
  { id: 'water', stackLimit: 50, solid: false },
  { id: 'sewage', stackLimit: 50, solid: false },
];

export const rules: FactoryRules = {
  buildings: new Map(buildings.map((b) => [b.id, b])),
  recipes: new Map(recipes.map((r) => [r.id, r])),
  items: new Map(items.map((i) => [i.id, i])),
  belt: { msPerCell: 1000 },
  pipe: { msPerCell: 500 },
  depotLimit: 100,
};
