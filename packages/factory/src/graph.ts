import { cellKey, type Dir, DIR_X, DIR_Z } from './grid';
import type { FactoryLayout, Layer, PlacedBelt, PlacedBuilding } from './layout';
import { compilePowerGrids, type PowerGrids } from './power';
import type { FactoryRules, ItemId, ItemStack } from './rules';

/** Fixed-point units in one cell of belt length. */
export const CELL = 1000;

/** How far an item on a free belt moves in a second, in cells. */
export function beltCellsPerSecond(graph: FactoryGraph): number {
  return (graph.beltSpeed / CELL) * (1000 / graph.tickMs);
}

/** How far a unit of fluid in a free pipe moves in a second, in cells. */
export function pipeCellsPerSecond(graph: FactoryGraph): number {
  return (graph.pipeSpeed / CELL) * (1000 / graph.tickMs);
}

export const NODE_LINE = 0;
export const NODE_CRAFTER = 1;
export const NODE_MINER = 2;
export const NODE_STORAGE = 3;
/** The depot: the one node holding the factory's shared inventory, always the last node. */
export const NODE_DEPOT = 4;
/** A building whose ports are the depot's: it has no links or state of its own. */
export const NODE_DEPOT_DOOR = 5;
/** A building with no role (only components, such as a power pole's): no links or state. */
export const NODE_INERT = 6;
export const NODE_GENERATOR = 7;

/** What a link may carry: anything (a line's own items, a transfer, the depot's), solids, fluids. */
export const LINK_ANY = 0;
export const LINK_SOLID = 1;
export const LINK_FLUID = 2;

/**
 * A layout compiled into flat arrays: the one input of a tick, on the CPU and (uploaded as is)
 * on the GPU. Nodes are the lines first (`[0, lineCount)`: belts, then pipes), then the
 * buildings, then the depot. The depot's links are the ports of the depot doors, one in from every building with a
 * `transfer` (its transfer link) and one out to every miner that consumes an item, so the shared
 * inventory has one writer.
 *
 * A line is a maximal run of belts (or of pipes) where each cell feeds the next; it is stored
 * tail to head. A link joins one output port of a node (a line's head, a building output) to one
 * input port of another (a line's tail, a building input) of the same layer. Every port has at
 * most one link, so a link's offer has exactly one reader and one writer.
 */
export interface FactoryGraph extends PowerGrids {
  readonly tickMs: number;
  /** Units a belt item moves per tick. */
  readonly beltSpeed: number;
  /** Units a unit of fluid moves per tick in a pipe. */
  readonly pipeSpeed: number;
  /** Units an item moves per tick on each line: the belt's or the pipe's speed. */
  readonly lineSpeed: Int32Array;
  /** Per line: 1 for a pipe. */
  readonly linePipe: Uint8Array;
  /** Units between two items on a belt. */
  readonly beltSpacing: number;

  readonly items: readonly ItemId[];
  readonly itemIndex: ReadonlyMap<ItemId, number>;
  readonly stackLimit: Int32Array;
  /** Per item: 1 when it rides belts, 0 for a fluid. */
  readonly itemSolid: Uint8Array;

  readonly nodeCount: number;
  readonly lineCount: number;
  readonly nodeKind: Uint8Array;
  readonly depotNode: number;
  readonly depotLimit: number;

  /** Line cells, tail to head: x, z per cell, and each cell's in / out direction. */
  readonly cellXZ: Int32Array;
  readonly cellInDir: Uint8Array;
  readonly cellOutDir: Uint8Array;
  readonly lineCellStart: Int32Array;
  readonly lineCellCount: Int32Array;
  /** Belt length in units and item capacity; a line's items live in `[lineItemStart, + capacity)` of the item pool. */
  readonly lineLength: Int32Array;
  readonly lineCapacity: Int32Array;
  readonly lineItemStart: Int32Array;
  readonly itemPoolSize: number;

  /** Per building (index = node - lineCount). */
  readonly buildings: readonly PlacedBuilding[];
  readonly slotStart: Int32Array;
  readonly inSlotCount: Int32Array;
  readonly outSlotCount: Int32Array;
  /** Initial slot items: fixed for crafters and miners, -1 (free) for storage. */
  readonly slotItemInit: Int32Array;
  /** The most a storage slot holds, 0 for the item's stack limit. */
  readonly slotLimit: Int32Array;
  readonly slotTotal: number;
  readonly recipeListStart: Int32Array;
  readonly recipeListCount: Int32Array;
  readonly recipeList: Int32Array;
  readonly minerPeriod: Int32Array;
  readonly minerYield: Int32Array;
  /** The transfer component: how often the building sends its output into the depot (0 for
   * never), and the link it sends by (-1 for none). */
  readonly transferMs: Int32Array;
  readonly transferLink: Int32Array;
  /** Items a miner takes from its input slot per yield; 0 when it takes none. */
  readonly minerConsume: Int32Array;
  /** A generator's fuels, in `[fuelStart, + fuelCount)` of the fuel tables; its slot j holds fuel j. */
  readonly fuelStart: Int32Array;
  readonly fuelCount: Int32Array;
  readonly fuelPower: Int32Array;
  readonly fuelMs: Int32Array;

  /** Recipes, densely indexed; their stacks reference items by index. */
  readonly recipes: readonly string[];
  readonly recipeIndex: ReadonlyMap<string, number>;
  readonly recipeDuration: Int32Array;
  readonly recipeInStart: Int32Array;
  readonly recipeInCount: Int32Array;
  readonly recipeOutStart: Int32Array;
  readonly recipeOutCount: Int32Array;
  readonly stackItem: Int32Array;
  readonly stackCount: Int32Array;

  readonly linkCount: number;
  readonly linkSrcNode: Int32Array;
  readonly linkDstNode: Int32Array;
  /**
   * The item a link out of the depot carries (-1 for none), or the one item a link out of a
   * building's output port may carry (-1 for any); -1 on every other link.
   */
  readonly linkItem: Int32Array;
  /** What a link out of a building may carry (`LINK_*`). */
  readonly linkPhase: Uint8Array;
  /** Links by source node and by destination node, each in port order. */
  readonly outLinkStart: Int32Array;
  readonly outLinkCount: Int32Array;
  readonly outLinks: Int32Array;
  readonly inLinkStart: Int32Array;
  readonly inLinkCount: Int32Array;
  readonly inLinks: Int32Array;
}

/**
 * How much faster than authored the factory runs: `belt` multiplies the belts' speed, `craft`
 * divides the time a recipe or a mining period takes.
 */
export interface FactorySpeed {
  readonly belt: number;
  readonly craft: number;
}

export const AUTHORED_SPEED: FactorySpeed = { belt: 1, craft: 1 };

// A duration shortened by `craft`, never below one millisecond
const scaledMs = (ms: number, craft: number): number => Math.max(1, Math.round(ms / craft));

export function compileGraph(
  layout: FactoryLayout,
  tickMs: number,
  speed: FactorySpeed = AUTHORED_SPEED,
): FactoryGraph {
  const rules = layout.rules;
  const items = [...rules.items.keys()];
  const itemIndex = new Map(items.map((id, i) => [id, i]));
  const itemOf = (id: ItemId): number => {
    const index = itemIndex.get(id);
    if (index === undefined) throw new Error(`Unknown item ${id}`);
    return index;
  };
  const stackLimit = Int32Array.from(items, (id) => rules.items.get(id)!.stackLimit);
  const itemSolid = Uint8Array.from(items, (id) => (rules.items.get(id)!.solid ? 1 : 0));

  const lines = [...traceLines(layout, 'belt'), ...traceLines(layout, 'pipe')];
  const lineCount = lines.length;
  const buildings = [...layout.buildings.values()];
  const nodeCount = lineCount + buildings.length + 1;
  const depotNode = nodeCount - 1;
  const nodeKind = new Uint8Array(nodeCount);
  nodeKind[depotNode] = NODE_DEPOT;

  // Lines.
  const cellTotal = lines.reduce((sum, line) => sum + line.length, 0);
  const cellXZ = new Int32Array(cellTotal * 2);
  const cellInDir = new Uint8Array(cellTotal);
  const cellOutDir = new Uint8Array(cellTotal);
  const lineCellStart = new Int32Array(lineCount);
  const lineCellCount = new Int32Array(lineCount);
  const lineLength = new Int32Array(lineCount);
  const lineCapacity = new Int32Array(lineCount);
  const lineItemStart = new Int32Array(lineCount);
  const lineSpeed = new Int32Array(lineCount);
  const linePipe = new Uint8Array(lineCount);
  const speedOf = (def: { msPerCell: number }) =>
    Math.floor((CELL * tickMs * speed.belt) / def.msPerCell);
  const beltSpeed = speedOf(rules.belt);
  const pipeSpeed = speedOf(rules.pipe);
  let cell = 0;
  let pool = 0;
  lines.forEach((line, l) => {
    nodeKind[l] = NODE_LINE;
    lineCellStart[l] = cell;
    lineCellCount[l] = line.length;
    lineLength[l] = line.length * CELL;
    lineCapacity[l] = line.length;
    lineItemStart[l] = pool;
    linePipe[l] = line[0].layer === 'pipe' ? 1 : 0;
    lineSpeed[l] = linePipe[l] ? pipeSpeed : beltSpeed;
    pool += line.length;
    for (const belt of line) {
      cellXZ[cell * 2] = belt.x;
      cellXZ[cell * 2 + 1] = belt.z;
      cellInDir[cell] = belt.inDir;
      cellOutDir[cell] = belt.outDir;
      cell++;
    }
  });

  // Recipes: every recipe any placed crafter names.
  const recipes: string[] = [];
  const recipeIndex = new Map<string, number>();
  for (const building of buildings) {
    const role = building.def.role;
    if (role?.kind !== 'crafter') continue;
    for (const id of role.recipes) {
      if (!recipeIndex.has(id)) {
        if (!rules.recipes.has(id)) throw new Error(`Unknown recipe ${id}`);
        recipeIndex.set(id, recipes.length);
        recipes.push(id);
      }
    }
  }
  const recipeDuration = new Int32Array(recipes.length);
  const recipeInStart = new Int32Array(recipes.length);
  const recipeInCount = new Int32Array(recipes.length);
  const recipeOutStart = new Int32Array(recipes.length);
  const recipeOutCount = new Int32Array(recipes.length);
  const stacks: ItemStack[] = [];
  recipes.forEach((id, r) => {
    const recipe = rules.recipes.get(id)!;
    recipeDuration[r] = scaledMs(recipe.durationMs, speed.craft);
    recipeInStart[r] = stacks.length;
    recipeInCount[r] = recipe.inputs.length;
    stacks.push(...recipe.inputs);
    recipeOutStart[r] = stacks.length;
    recipeOutCount[r] = recipe.outputs.length;
    stacks.push(...recipe.outputs);
  });
  const stackItem = Int32Array.from(stacks, (s) => itemOf(s.item));
  const stackCount = Int32Array.from(stacks, (s) => s.count);

  // Buildings.
  const b = buildings.length;
  const slotStart = new Int32Array(b);
  const inSlotCount = new Int32Array(b);
  const outSlotCount = new Int32Array(b);
  const recipeListStart = new Int32Array(b);
  const recipeListCount = new Int32Array(b);
  const minerPeriod = new Int32Array(b);
  const minerYield = new Int32Array(b);
  const minerConsume = new Int32Array(b);
  const transferMs = new Int32Array(b);
  const slotLimit = new Int32Array(b);
  const fuelStart = new Int32Array(b);
  const fuelCount = new Int32Array(b);
  const fuelPower: number[] = [];
  const fuelMs: number[] = [];
  const slotItems: number[] = [];
  const recipeList: number[] = [];
  buildings.forEach((building, i) => {
    const role = building.def.role;
    slotStart[i] = slotItems.length;
    recipeListStart[i] = recipeList.length;
    if (building.def.transfer)
      transferMs[i] = scaledMs(building.def.transfer.periodMs, speed.craft);
    if (!role) {
      nodeKind[lineCount + i] = NODE_INERT;
    } else if (role.kind === 'crafter') {
      nodeKind[lineCount + i] = NODE_CRAFTER;
      const inputs = new Set<number>();
      const outputs = new Set<number>();
      for (const id of role.recipes) {
        const recipe = rules.recipes.get(id)!;
        for (const s of recipe.inputs) inputs.add(itemOf(s.item));
        for (const s of recipe.outputs) outputs.add(itemOf(s.item));
        recipeList.push(recipeIndex.get(id)!);
      }
      slotItems.push(...inputs, ...outputs);
      inSlotCount[i] = inputs.size;
      outSlotCount[i] = outputs.size;
    } else if (role.kind === 'miner') {
      nodeKind[lineCount + i] = NODE_MINER;
      const mined = layout.minedYield(building);
      minerPeriod[i] = scaledMs(role.periodMs, speed.craft);
      minerYield[i] = mined.count;
      if (mined.consume) {
        slotItems.push(itemOf(mined.consume.item));
        inSlotCount[i] = 1;
        minerConsume[i] = mined.consume.count;
      }
      slotItems.push(itemOf(mined.item));
      outSlotCount[i] = 1;
    } else if (role.kind === 'depot') {
      nodeKind[lineCount + i] = NODE_DEPOT_DOOR;
    } else if (role.kind === 'generator') {
      nodeKind[lineCount + i] = NODE_GENERATOR;
      fuelStart[i] = fuelPower.length;
      fuelCount[i] = role.fuels.length;
      for (const fuel of role.fuels) {
        slotItems.push(itemOf(fuel.item));
        fuelPower.push(fuel.power);
        fuelMs.push(scaledMs(fuel.burnMs, speed.craft));
      }
      inSlotCount[i] = role.fuels.length;
    } else {
      nodeKind[lineCount + i] = NODE_STORAGE;
      for (let s = 0; s < role.slots; s++) slotItems.push(-1);
      inSlotCount[i] = role.slots;
      slotLimit[i] = role.slotLimit ?? 0;
    }
    recipeListCount[i] = recipeList.length - recipeListStart[i];
  });

  // Links, found from the source side: a line's head and every building output.
  const lineByTail = new Map<number, number>();
  lines.forEach((line, l) => lineByTail.set(layerKey(line[0].x, line[0].z, line[0].layer), l));
  const buildingNode = new Map(buildings.map((building, i) => [building.handle, lineCount + i]));
  // The depot's ports are numbered in building order, then the transfer and consume links
  let depotIn = 0;
  let depotOut = 0;
  const inputPortAt = new Map<number, { node: number; port: number }>();
  for (const building of buildings) {
    const door = building.def.role?.kind === 'depot';
    for (const port of layout.inputPorts(building)) {
      inputPortAt.set(portKey(port.x, port.z, port.dir, port.layer), {
        node: door ? depotNode : buildingNode.get(building.handle)!,
        port: door ? depotIn++ : port.index,
      });
    }
  }
  type Link = {
    src: number;
    srcPort: number;
    dst: number;
    dstPort: number;
    item: number;
    phase: number;
  };
  const links: Link[] = [];
  /** The receiver of an item leaving cell (x, z) moving `dir` on `layer`. */
  const receiverOf = (
    x: number,
    z: number,
    dir: Dir,
    layer: Layer,
  ): { node: number; port: number } | undefined => {
    const tx = x + DIR_X[dir];
    const tz = z + DIR_Z[dir];
    const line = lineByTail.get(layerKey(tx, tz, layer));
    if (line !== undefined && lines[line][0].inDir === dir) return { node: line, port: 0 };
    return inputPortAt.get(portKey(tx, tz, dir, layer));
  };
  lines.forEach((line, l) => {
    const head = line[line.length - 1];
    const receiver = receiverOf(head.x, head.z, head.outDir, head.layer);
    if (receiver) {
      const { node: dst, port: dstPort } = receiver;
      links.push({ src: l, srcPort: 0, dst, dstPort, item: -1, phase: LINK_ANY });
    }
  });
  for (const building of buildings) {
    const door = building.def.role?.kind === 'depot';
    const node = door ? depotNode : buildingNode.get(building.handle)!;
    for (const port of layout.outputPorts(building)) {
      const srcPort = door ? depotOut++ : port.index;
      const receiver = receiverOf(port.x, port.z, port.dir, port.layer);
      if (!receiver) continue;
      const item = layout.outputItem(building, port.index);
      links.push({
        src: node,
        srcPort,
        dst: receiver.node,
        dstPort: receiver.port,
        item: item === null ? -1 : itemOf(item),
        phase: port.layer === 'pipe' ? LINK_FLUID : LINK_SOLID,
      });
    }
  }
  const transferLink = new Int32Array(b).fill(-1);
  buildings.forEach((building, i) => {
    const node = buildingNode.get(building.handle)!;
    if (transferMs[i] > 0) {
      transferLink[i] = links.length;
      const srcPort = building.def.outputs.length;
      links.push({
        src: node,
        srcPort,
        dst: depotNode,
        dstPort: depotIn++,
        item: -1,
        phase: LINK_ANY,
      });
    }
    if (building.def.role?.kind !== 'miner') return;
    const consume = layout.minedYield(building).consume;
    if (consume) {
      const item = itemOf(consume.item);
      const dstPort = building.def.inputs.length;
      links.push({
        src: depotNode,
        srcPort: depotOut++,
        dst: node,
        dstPort,
        item,
        phase: LINK_ANY,
      });
    }
  });
  const byOut = links
    .map((_, i) => i)
    .sort((a, c) => links[a].src - links[c].src || links[a].srcPort - links[c].srcPort);
  const byIn = links
    .map((_, i) => i)
    .sort((a, c) => links[a].dst - links[c].dst || links[a].dstPort - links[c].dstPort);
  const csr = (order: number[], nodeOf: (link: Link) => number) => {
    const start = new Int32Array(nodeCount);
    const count = new Int32Array(nodeCount);
    order.forEach((link, i) => {
      const node = nodeOf(links[link]);
      if (count[node] === 0) start[node] = i;
      count[node]++;
    });
    return { start, count, list: Int32Array.from(order) };
  };
  const out = csr(byOut, (link) => link.src);
  const into = csr(byIn, (link) => link.dst);

  return {
    tickMs,
    beltSpeed,
    pipeSpeed,
    lineSpeed,
    linePipe,
    beltSpacing: CELL,
    items,
    itemIndex,
    stackLimit,
    itemSolid,
    nodeCount,
    lineCount,
    nodeKind,
    depotNode,
    depotLimit: rules.depotLimit,
    cellXZ,
    cellInDir,
    cellOutDir,
    lineCellStart,
    lineCellCount,
    lineLength,
    lineCapacity,
    lineItemStart,
    itemPoolSize: pool,
    buildings,
    slotStart,
    inSlotCount,
    outSlotCount,
    slotItemInit: Int32Array.from(slotItems),
    slotTotal: slotItems.length,
    slotLimit,
    recipeListStart,
    recipeListCount,
    recipeList: Int32Array.from(recipeList),
    minerPeriod,
    minerYield,
    minerConsume,
    transferMs,
    transferLink,
    fuelStart,
    fuelCount,
    fuelPower: Int32Array.from(fuelPower),
    fuelMs: Int32Array.from(fuelMs),
    ...compilePowerGrids(buildings),
    recipes,
    recipeIndex,
    recipeDuration,
    recipeInStart,
    recipeInCount,
    recipeOutStart,
    recipeOutCount,
    stackItem,
    stackCount,
    linkCount: links.length,
    linkSrcNode: Int32Array.from(links, (link) => link.src),
    linkDstNode: Int32Array.from(links, (link) => link.dst),
    linkItem: Int32Array.from(links, (link) => link.item),
    linkPhase: Uint8Array.from(links, (link) => link.phase),
    outLinkStart: out.start,
    outLinkCount: out.count,
    outLinks: out.list,
    inLinkStart: into.start,
    inLinkCount: into.count,
    inLinks: into.list,
  };
}

function layerKey(x: number, z: number, layer: Layer): number {
  return cellKey(x, z) * 2 + (layer === 'pipe' ? 1 : 0);
}

function portKey(x: number, z: number, dir: Dir, layer: Layer): number {
  return layerKey(x, z, layer) * 4 + dir;
}

/**
 * Splits the belts (or pipes) into lines, each tail to head. A cell's successor is the cell its
 * items move into when that cell takes them from this side; a cell has at most one predecessor,
 * so lines are simple paths, or cycles, which are cut at their first cell in map order.
 */
function traceLines(layout: FactoryLayout, layer: Layer): PlacedBelt[][] {
  const cells = layout.cells(layer);
  const next = (belt: PlacedBelt): PlacedBelt | undefined => {
    const successor = cells.get(cellKey(belt.x + DIR_X[belt.outDir], belt.z + DIR_Z[belt.outDir]));
    return successor && successor.inDir === belt.outDir ? successor : undefined;
  };
  const hasPredecessor = new Set<PlacedBelt>();
  for (const belt of cells.values()) {
    const successor = next(belt);
    if (successor) hasPredecessor.add(successor);
  }
  const visited = new Set<PlacedBelt>();
  const lines: PlacedBelt[][] = [];
  const walk = (tail: PlacedBelt) => {
    const line: PlacedBelt[] = [];
    for (let belt: PlacedBelt | undefined = tail; belt && !visited.has(belt); belt = next(belt)) {
      visited.add(belt);
      line.push(belt);
    }
    lines.push(line);
  };
  for (const belt of cells.values()) if (!hasPredecessor.has(belt)) walk(belt);
  for (const belt of cells.values()) if (!visited.has(belt)) walk(belt);
  return lines;
}
