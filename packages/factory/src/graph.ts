import { cellKey, type Dir, DIR_X, DIR_Z } from './grid';
import type { FactoryLayout, PlacedBelt, PlacedBuilding } from './layout';
import type { FactoryRules, ItemId, ItemStack } from './rules';

/** Fixed-point units in one cell of belt length. */
export const CELL = 1000;

/** How far an item on a free belt moves in a second, in cells. */
export function beltCellsPerSecond(graph: FactoryGraph): number {
  return (graph.beltSpeed / CELL) * (1000 / graph.tickMs);
}

export const NODE_LINE = 0;
export const NODE_CRAFTER = 1;
export const NODE_MINER = 2;
export const NODE_STORAGE = 3;

/**
 * A layout compiled into flat arrays: the one input of a tick, on the CPU and (uploaded as is)
 * on the GPU. Nodes are the belt lines first (`[0, lineCount)`), then the buildings.
 *
 * A line is a maximal run of belts where each belt feeds the next; it is stored tail to head.
 * A link joins one output port of a node (a line's head, a building output) to one input port
 * of another (a line's tail, a building input). Every port has at most one link, so a link's
 * offer has exactly one reader and one writer.
 */
export interface FactoryGraph {
  readonly tickMs: number;
  /** Units a belt item moves per tick. */
  readonly beltSpeed: number;
  /** Units between two items on a belt. */
  readonly beltSpacing: number;

  readonly items: readonly ItemId[];
  readonly itemIndex: ReadonlyMap<ItemId, number>;
  readonly stackLimit: Int32Array;

  readonly nodeCount: number;
  readonly lineCount: number;
  readonly nodeKind: Uint8Array;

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
  readonly slotTotal: number;
  readonly recipeListStart: Int32Array;
  readonly recipeListCount: Int32Array;
  readonly recipeList: Int32Array;
  readonly minerPeriod: Int32Array;
  readonly minerYield: Int32Array;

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

  const lines = traceLines(layout);
  const lineCount = lines.length;
  const buildings = [...layout.buildings.values()];
  const nodeCount = lineCount + buildings.length;
  const nodeKind = new Uint8Array(nodeCount);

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
  let cell = 0;
  let pool = 0;
  lines.forEach((line, l) => {
    nodeKind[l] = NODE_LINE;
    lineCellStart[l] = cell;
    lineCellCount[l] = line.length;
    lineLength[l] = line.length * CELL;
    lineCapacity[l] = line.length;
    lineItemStart[l] = pool;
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
    if (building.def.role.kind !== 'crafter') continue;
    for (const id of building.def.role.recipes) {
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
  const slotItems: number[] = [];
  const recipeList: number[] = [];
  buildings.forEach((building, i) => {
    const role = building.def.role;
    slotStart[i] = slotItems.length;
    recipeListStart[i] = recipeList.length;
    if (role.kind === 'crafter') {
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
      const item = layout.minedItem(building.def, building, building.rot);
      minerPeriod[i] = scaledMs(role.periodMs, speed.craft);
      minerYield[i] = item === undefined ? 0 : role.yields.find((y) => y.item === item)!.count;
      slotItems.push(item === undefined ? -1 : itemOf(item));
      outSlotCount[i] = 1;
    } else {
      nodeKind[lineCount + i] = NODE_STORAGE;
      for (let s = 0; s < role.slots; s++) slotItems.push(-1);
      inSlotCount[i] = role.slots;
    }
    recipeListCount[i] = recipeList.length - recipeListStart[i];
  });

  // Links, found from the source side: a line's head and every building output.
  const lineByTailCell = new Map<number, number>();
  lines.forEach((line, l) => lineByTailCell.set(cellKey(line[0].x, line[0].z), l));
  const buildingNode = new Map(buildings.map((building, i) => [building.handle, lineCount + i]));
  const inputPortAt = new Map<number, { node: number; port: number }>();
  for (const building of buildings) {
    for (const port of layout.inputPorts(building)) {
      inputPortAt.set(portKey(port.x, port.z, port.dir), {
        node: buildingNode.get(building.handle)!,
        port: port.index,
      });
    }
  }
  type Link = { src: number; srcPort: number; dst: number; dstPort: number };
  const links: Link[] = [];
  /** The receiver of an item leaving cell (x, z) moving `dir`. */
  const receiverOf = (
    x: number,
    z: number,
    dir: Dir,
  ): { node: number; port: number } | undefined => {
    const tx = x + DIR_X[dir];
    const tz = z + DIR_Z[dir];
    const line = lineByTailCell.get(cellKey(tx, tz));
    if (line !== undefined && lines[line][0].inDir === dir) return { node: line, port: 0 };
    return inputPortAt.get(portKey(tx, tz, dir));
  };
  lines.forEach((line, l) => {
    const head = line[line.length - 1];
    const receiver = receiverOf(head.x, head.z, head.outDir);
    if (receiver) links.push({ src: l, srcPort: 0, dst: receiver.node, dstPort: receiver.port });
  });
  for (const building of buildings) {
    const node = buildingNode.get(building.handle)!;
    for (const port of layout.outputPorts(building)) {
      const receiver = receiverOf(port.x, port.z, port.dir);
      if (receiver)
        links.push({ src: node, srcPort: port.index, dst: receiver.node, dstPort: receiver.port });
    }
  }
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

  const beltSpeed = Math.floor((CELL * tickMs * speed.belt) / rules.belt.msPerCell);
  return {
    tickMs,
    beltSpeed,
    beltSpacing: CELL,
    items,
    itemIndex,
    stackLimit,
    nodeCount,
    lineCount,
    nodeKind,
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
    recipeListStart,
    recipeListCount,
    recipeList: Int32Array.from(recipeList),
    minerPeriod,
    minerYield,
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
    outLinkStart: out.start,
    outLinkCount: out.count,
    outLinks: out.list,
    inLinkStart: into.start,
    inLinkCount: into.count,
    inLinks: into.list,
  };
}

function portKey(x: number, z: number, dir: Dir): number {
  return cellKey(x, z) * 4 + dir;
}

/**
 * Splits the belts into lines, each tail to head. A belt's successor is the belt its items move
 * into when that belt takes them from this side; a belt has at most one predecessor, so lines are
 * simple paths, or cycles, which are cut at their first belt in map order.
 */
function traceLines(layout: FactoryLayout): PlacedBelt[][] {
  const next = (belt: PlacedBelt): PlacedBelt | undefined => {
    const successor = layout.belts.get(
      cellKey(belt.x + DIR_X[belt.outDir], belt.z + DIR_Z[belt.outDir]),
    );
    return successor && successor.inDir === belt.outDir ? successor : undefined;
  };
  const hasPredecessor = new Set<PlacedBelt>();
  for (const belt of layout.belts.values()) {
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
  for (const belt of layout.belts.values()) if (!hasPredecessor.has(belt)) walk(belt);
  for (const belt of layout.belts.values()) if (!visited.has(belt)) walk(belt);
  return lines;
}
