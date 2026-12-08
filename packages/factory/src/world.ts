import {
  AUTHORED_SPEED,
  CELL,
  compileGraph,
  type FactoryGraph,
  type FactorySpeed,
  NODE_STORAGE,
} from './graph';
import { cellKey } from './grid';
import { type BuildingHandle, FactoryLayout } from './layout';
import type { FactoryRules, ItemId } from './rules';
import { FactoryState } from './state';
import { tick } from './tick';

export interface FactoryWorldOptions {
  /** Length of one simulation step. */
  readonly tickMs: number;
}

/**
 * A layout with its compiled graph and running state. Edits go to `layout` and recipe pins to
 * `setRecipe`; neither touches the state until the next `sync()` (which `step()` does first),
 * which recompiles and carries the running state over (items stay on the belt cells that still
 * exist, buildings keep their buffers, recipe and progress), then applies the pins. So a state
 * ticked elsewhere (the GPU) and read back into `state` takes the edits the same way.
 */
export class FactoryWorld {
  readonly layout: FactoryLayout;
  graph: FactoryGraph;
  state: FactoryState;
  private compiledVersion: number;
  private readonly pins = new Map<BuildingHandle, string | null>();
  private compiledSpeed: FactorySpeed = AUTHORED_SPEED;
  /** Takes effect at the next `sync()`, like an edit. */
  speed: FactorySpeed = AUTHORED_SPEED;

  constructor(
    readonly rules: FactoryRules,
    readonly options: FactoryWorldOptions,
  ) {
    this.layout = new FactoryLayout(rules);
    this.graph = compileGraph(this.layout, options.tickMs);
    this.state = new FactoryState(this.graph);
    this.compiledVersion = this.layout.version;
  }

  step(): void {
    this.sync();
    tick(this.graph, this.state);
  }

  /** Whether edits wait for the next `sync()`. */
  get dirty(): boolean {
    return (
      this.compiledVersion !== this.layout.version ||
      this.compiledSpeed !== this.speed ||
      this.pins.size > 0
    );
  }

  sync(): void {
    if (this.compiledVersion !== this.layout.version || this.compiledSpeed !== this.speed) {
      const snapshot = takeSnapshot(this.graph, this.state);
      this.graph = compileGraph(this.layout, this.options.tickMs, this.speed);
      this.compiledSpeed = this.speed;
      this.state = new FactoryState(this.graph);
      restoreSnapshot(this.graph, this.state, snapshot);
      this.state.tick = snapshot.tick;
      this.compiledVersion = this.layout.version;
    }
    for (const [handle, recipe] of this.pins) {
      const b = this.buildingIndex(handle);
      if (b >= 0) {
        this.state.pinnedRecipe[b] = recipe === null ? -1 : this.graph.recipeIndex.get(recipe)!;
      }
    }
    this.pins.clear();
  }

  /** Index of a building in the current graph's building arrays; -1 until a sync compiles it. */
  buildingIndex(handle: BuildingHandle): number {
    return this.graph.buildings.findIndex((b) => b.handle === handle);
  }

  /** Pins a building to one recipe, or back to automatic choice with null, from the next sync. */
  setRecipe(handle: BuildingHandle, recipe: string | null): void {
    const building = this.layout.buildings.get(handle);
    if (!building) throw new Error(`No building ${handle}`);
    const role = building.def.role;
    if (recipe !== null && (role?.kind !== 'crafter' || !role.recipes.includes(recipe)))
      throw new Error(`${recipe} is not a recipe of building ${handle}`);
    this.pins.set(handle, recipe);
  }

  /** What the depot holds, by item, as of the last sync. */
  depotContents(): Map<ItemId, number> {
    const result = new Map<ItemId, number>();
    this.state.depot.forEach((count, item) => {
      if (count > 0) result.set(this.graph.items[item], count);
    });
    return result;
  }

  /** The stacks a building holds, by item, as of the last sync; empty before one compiles it. */
  contents(handle: BuildingHandle): Map<ItemId, number> {
    const b = this.buildingIndex(handle);
    const result = new Map<ItemId, number>();
    if (b < 0) return result;
    const g = this.graph;
    const slots = g.inSlotCount[b] + g.outSlotCount[b];
    for (let i = 0; i < slots; i++) {
      const slot = g.slotStart[b] + i;
      const item = this.state.slotItem[slot];
      if (item < 0 || this.state.slotCount[slot] === 0) continue;
      const id = g.items[item];
      result.set(id, (result.get(id) ?? 0) + this.state.slotCount[slot]);
    }
    return result;
  }
}

interface Snapshot {
  tick: number;
  depot: Map<ItemId, number>;
  /** Belt items: cell, distance to the cell's exit edge, item. */
  belt: { cell: number; within: number; item: ItemId }[];
  buildings: Map<
    BuildingHandle,
    {
      slots: { item: ItemId; count: number }[];
      active: string | null;
      pinned: string | null;
      last: string | null;
      progress: number;
      transferTimer: number;
      cursor: number;
      /** A generator's burning fuel item. */
      fuel: ItemId | null;
    }
  >;
}

/** A line cell's key: its cell and its layer, so items never cross from a belt to a pipe. */
function lineCellKey(g: FactoryGraph, line: number, cell: number): number {
  return cellKey(g.cellXZ[cell * 2], g.cellXZ[cell * 2 + 1]) * 2 + g.linePipe[line];
}

function takeSnapshot(g: FactoryGraph, s: FactoryState): Snapshot {
  const belt: Snapshot['belt'] = [];
  for (let l = 0; l < g.lineCount; l++) {
    const cells = g.lineCellCount[l];
    const head = g.lineCellStart[l] + cells - 1;
    for (let i = 0; i < s.lineItems[l]; i++) {
      const slot = g.lineItemStart[l] + ((s.lineHead[l] + i) % g.lineCapacity[l]);
      const k = Math.min(Math.floor(s.itemPos[slot] / CELL), cells - 1);
      const cell = head - k;
      belt.push({
        cell: lineCellKey(g, l, cell),
        within: s.itemPos[slot] - k * CELL,
        item: g.items[s.itemId[slot]],
      });
    }
  }
  const buildings: Snapshot['buildings'] = new Map();
  g.buildings.forEach((building, b) => {
    const slots: { item: ItemId; count: number }[] = [];
    for (let i = 0; i < g.inSlotCount[b] + g.outSlotCount[b]; i++) {
      const slot = g.slotStart[b] + i;
      if (s.slotItem[slot] >= 0 && s.slotCount[slot] > 0) {
        slots.push({ item: g.items[s.slotItem[slot]], count: s.slotCount[slot] });
      }
    }
    buildings.set(building.handle, {
      slots,
      active: s.activeRecipe[b] >= 0 ? g.recipes[s.activeRecipe[b]] : null,
      pinned: s.pinnedRecipe[b] >= 0 ? g.recipes[s.pinnedRecipe[b]] : null,
      last: s.lastRecipe[b] >= 0 ? g.recipes[s.lastRecipe[b]] : null,
      progress: s.progress[b],
      transferTimer: s.transferTimer[b],
      cursor: s.cursor[b],
      fuel:
        s.fuel[b] >= 0 ? g.items[s.slotItem[g.slotStart[b] + s.fuel[b] - g.fuelStart[b]]] : null,
    });
  });
  const depot = new Map<ItemId, number>();
  s.depot.forEach((count, item) => {
    if (count > 0) depot.set(g.items[item], count);
  });
  return { tick: s.tick, depot, belt, buildings };
}

function restoreSnapshot(g: FactoryGraph, s: FactoryState, snapshot: Snapshot): void {
  for (const [item, count] of snapshot.depot) s.depot[g.itemIndex.get(item)!] = count;

  // Belt items, re-spaced in head-first order on the lines that now hold their cells.
  const cellLine = new Map<number, { line: number; fromHead: number }>();
  for (let l = 0; l < g.lineCount; l++) {
    const cells = g.lineCellCount[l];
    for (let i = 0; i < cells; i++) {
      const cell = g.lineCellStart[l] + i;
      cellLine.set(lineCellKey(g, l, cell), {
        line: l,
        fromHead: cells - 1 - i,
      });
    }
  }
  const perLine = new Map<number, { pos: number; item: number }[]>();
  for (const entry of snapshot.belt) {
    const at = cellLine.get(entry.cell);
    if (!at) continue;
    const list = perLine.get(at.line) ?? [];
    list.push({ pos: at.fromHead * CELL + entry.within, item: g.itemIndex.get(entry.item)! });
    perLine.set(at.line, list);
  }
  for (const [line, list] of perLine) {
    list.sort((a, b) => a.pos - b.pos);
    const base = g.lineItemStart[line];
    const entry = g.lineLength[line] - g.beltSpacing;
    let limit = 0;
    let count = 0;
    for (const { pos, item } of list) {
      const placed = Math.max(pos, limit);
      if (placed > entry || count >= g.lineCapacity[line]) break;
      s.itemPos[base + count] = placed;
      s.itemId[base + count] = item;
      limit = placed + g.beltSpacing;
      count++;
    }
    s.lineItems[line] = count;
  }

  g.buildings.forEach((building, b) => {
    const old = snapshot.buildings.get(building.handle);
    if (!old) return;
    const start = g.slotStart[b];
    const slots = g.inSlotCount[b] + g.outSlotCount[b];
    if (g.nodeKind[g.lineCount + b] === NODE_STORAGE) {
      old.slots.slice(0, slots).forEach(({ item, count }, i) => {
        s.slotItem[start + i] = g.itemIndex.get(item)!;
        s.slotCount[start + i] = count;
      });
    } else {
      for (const { item, count } of old.slots) {
        const index = g.itemIndex.get(item)!;
        for (let i = 0; i < slots; i++) {
          if (s.slotItem[start + i] === index) {
            s.slotCount[start + i] = count;
            break;
          }
        }
      }
    }
    const active = old.active === null ? undefined : g.recipeIndex.get(old.active);
    s.activeRecipe[b] = active ?? -1;
    s.progress[b] = active === undefined && old.active !== null ? 0 : old.progress;
    s.pinnedRecipe[b] = old.pinned === null ? -1 : (g.recipeIndex.get(old.pinned) ?? -1);
    s.lastRecipe[b] = old.last === null ? -1 : (g.recipeIndex.get(old.last) ?? -1);
    s.cursor[b] = old.cursor;
    s.transferTimer[b] = g.transferMs[b] > 0 ? Math.min(old.transferTimer, g.transferMs[b]) : 0;
    if (old.fuel !== null) {
      const item = g.itemIndex.get(old.fuel)!;
      for (let j = 0; j < g.fuelCount[b]; j++) {
        if (s.slotItem[g.slotStart[b] + j] === item) s.fuel[b] = g.fuelStart[b] + j;
      }
    }
  });
}
