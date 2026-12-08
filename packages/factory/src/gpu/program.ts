import {
  type FactoryGraph,
  LINK_ANY,
  LINK_FLUID,
  LINK_SOLID,
  NODE_CRAFTER,
  NODE_DEPOT,
  NODE_DEPOT_DOOR,
  NODE_GENERATOR,
  NODE_INERT,
  NODE_LINE,
  NODE_MINER,
  NODE_STORAGE,
} from '../graph';
import {
  type FactoryState,
  STATUS_BLOCKED,
  STATUS_IDLE,
  STATUS_UNPOWERED,
  STATUS_WORKING,
} from '../state';

// The simulation's tick as GPU kernels: the twin of `tick.ts`, which must give exactly its
// integers. The renderer runs it over the graph and state tables named below (its
// FactoryTickProgram contract): the kernels read them through `g` / `s` / `set_s` and the
// offsets in `p`, which the renderer declares.

/** The graph's scalars the kernels read, as `p.<snake_case name>`. */
export const FACTORY_GRAPH_SCALARS = [
  'tickMs',
  'beltSpacing',
  'nodeCount',
  'lineCount',
  'linkCount',
  'depotNode',
  'depotLimit',
  'gridCount',
] as const satisfies readonly (keyof FactoryGraph)[];

export const FACTORY_GRAPH_TABLES = [
  'stackLimit',
  'itemSolid',
  'nodeKind',
  'cellXZ',
  'cellInDir',
  'cellOutDir',
  'lineCellStart',
  'lineCellCount',
  'lineCapacity',
  'lineLength',
  'lineItemStart',
  'lineSpeed',
  'linePipe',
  'slotStart',
  'inSlotCount',
  'outSlotCount',
  'slotLimit',
  'recipeListStart',
  'recipeListCount',
  'recipeList',
  'minerPeriod',
  'minerYield',
  'minerConsume',
  'transferMs',
  'transferLink',
  'fuelStart',
  'fuelCount',
  'fuelPower',
  'fuelMs',
  'gridOf',
  'gridMemberStart',
  'gridMemberCount',
  'gridMembers',
  'powerUse',
  'powerSupply',
  'recipeDuration',
  'recipeInStart',
  'recipeInCount',
  'recipeOutStart',
  'recipeOutCount',
  'stackItem',
  'stackCount',
  'outLinkStart',
  'outLinkCount',
  'outLinks',
  'inLinkStart',
  'inLinkCount',
  'inLinks',
  'linkItem',
  'linkPhase',
  'linkDstNode',
] as const satisfies readonly (keyof FactoryGraph)[];

/** Every table of the running state: what the GPU holds, and what a readback brings back. */
export const FACTORY_STATE_TABLES = [
  'itemPos',
  'itemId',
  'lineHead',
  'lineItems',
  'slotItem',
  'slotCount',
  'depot',
  'activeRecipe',
  'progress',
  'pinnedRecipe',
  'lastRecipe',
  'status',
  'cursor',
  'fuel',
  'transferTimer',
  'gridSupply',
  'gridDemand',
  'offer',
  'offerCount',
  'offerSlot',
  'accepted',
] as const satisfies readonly (keyof FactoryState)[];

/** The constants the kernels share with the CPU tick, generated so the two cannot disagree. */
function constantsWgsl(): string {
  const constants = {
    NODE_LINE,
    NODE_CRAFTER,
    NODE_MINER,
    NODE_STORAGE,
    NODE_DEPOT,
    NODE_DEPOT_DOOR,
    NODE_INERT,
    NODE_GENERATOR,
    LINK_ANY,
    LINK_SOLID,
    LINK_FLUID,
    STATUS_IDLE,
    STATUS_WORKING,
    STATUS_BLOCKED,
    STATUS_UNPOWERED,
  };
  const lines = Object.entries(constants).map(([name, value]) => `const ${name} = ${value};`);
  return `// Generated from packages/factory graph.ts / state.ts.\n${lines.join('\n')}\n`;
}

// Every .wgsl beside this file, inlined by the wgsl loader
const files = import.meta.glob<string>('./*.wgsl', { eager: true, import: 'default' });
const fragment = (file: string) => {
  const source = files[`./${file}`];
  if (source === undefined) throw new Error(`factory tick: no ${file}`);
  return [file, source] as const;
};

/** The kernels of one tick, in dispatch order; each runs one thread per node. */
export const FACTORY_TICK_KERNELS = ['power', 'produce', 'accept', 'commit'] as const;

/** The tick as the renderer's FactoryJob takes it. */
export const factoryTickProgram = {
  id: 'factory_tick',
  fragments: new Map<string, string>([
    ['constants.wgsl', constantsWgsl()],
    ...[
      'slots.wgsl',
      'recipes.wgsl',
      'power.wgsl',
      'machines.wgsl',
      'produce.wgsl',
      'accept.wgsl',
      'commit.wgsl',
    ].map(fragment),
  ]),
  kernels: FACTORY_TICK_KERNELS,
  graphScalars: FACTORY_GRAPH_SCALARS,
  graphTables: FACTORY_GRAPH_TABLES,
  stateTables: FACTORY_STATE_TABLES,
} as const;
