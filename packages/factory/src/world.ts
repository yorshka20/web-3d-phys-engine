import {
  AUTHORED_SPEED,
  CELL,
  compileGraph,
  type FactoryGraph,
  type FactorySpeed,
  NODE_STORAGE,
} from './graph';
import { cellKey, type Rotation } from './grid';
import { type BuildingHandle, FactoryLayout, type PlacedBelt } from './layout';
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
  /** Item moves the player asked for, made in order at the next sync. */
  private readonly moves: ItemMove[] = [];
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
      this.pins.size > 0 ||
      this.moves.length > 0
    );
  }

  sync(): void {
    if (this.compiledVersion !== this.layout.version || this.compiledSpeed !== this.speed) {
      this.recompile(takeSnapshot(this.graph, this.state));
    }
    for (const [handle, recipe] of this.pins) {
      const b = this.buildingIndex(handle);
      if (b >= 0) {
        this.state.pinnedRecipe[b] = recipe === null ? -1 : this.graph.recipeIndex.get(recipe)!;
      }
    }
    this.pins.clear();
    for (const move of this.moves) applyMove(this, move);
    this.moves.length = 0;
  }

  /**
   * Puts `count` of an item in the depot at the next sync, up to the depot's limit: how the
   * player gets what nothing in the factory makes yet (the first seed of a planter).
   */
  give(item: ItemId, count: number): void {
    if (!this.rules.items.has(item)) throw new Error(`Unknown item ${item}`);
    this.moves.push({ kind: 'give', item, count });
  }

  /**
   * Moves up to `count` of what input `slot` of a building holds (a crafter's, a miner's or a
   * generator's: slots with a fixed item) from the depot into it at the next sync, as much as
   * the depot has and the slot takes.
   */
  fill(handle: BuildingHandle, slot: number, count: number): void {
    this.moves.push({ kind: 'fill', handle, slot, count });
  }

  /** Moves what `slot` of a building holds into the depot at the next sync, as much as it takes. */
  collect(handle: BuildingHandle, slot: number): void {
    this.moves.push({ kind: 'collect', handle, slot });
  }

  private recompile(snapshot: Snapshot): void {
    this.graph = compileGraph(this.layout, this.options.tickMs, this.speed);
    this.compiledSpeed = this.speed;
    this.state = new FactoryState(this.graph);
    restoreSnapshot(this.graph, this.state, snapshot);
    this.state.tick = snapshot.tick;
    this.compiledVersion = this.layout.version;
  }

  /**
   * The layout, the speed and the running state as of the last sync (or readback), with the
   * edits and pins made since (item moves not yet made are left out): what `FactoryWorld.load`
   * builds the same world from.
   */
  save(): FactorySave {
    const snapshot = takeSnapshot(this.graph, this.state);
    const buildings = [...this.layout.buildings.values()].map((b): SavedBuilding => {
      const role = b.def.role;
      const state = snapshot.buildings.get(b.handle);
      const pinned = this.pins.has(b.handle) ? this.pins.get(b.handle)! : (state?.pinned ?? null);
      return {
        handle: b.handle,
        id: b.def.id,
        x: b.x,
        z: b.z,
        rot: b.rot,
        mined: role?.kind === 'miner' ? this.layout.minedYield(b).item : undefined,
        outputs:
          role?.kind === 'depot'
            ? b.def.outputs.map((_, port) => this.layout.outputItem(b, port))
            : undefined,
        pinned,
        state,
      };
    });
    return {
      version: SAVE_VERSION,
      speed: this.speed,
      buildings,
      cells: [...this.layout.belts.values(), ...this.layout.pipes.values()],
      tick: snapshot.tick,
      depot: [...snapshot.depot],
      belt: snapshot.belt,
    };
  }

  /** A world built from a save (`restore`). */
  static load(rules: FactoryRules, options: FactoryWorldOptions, save: FactorySave): FactoryWorld {
    const world = new FactoryWorld(rules, options);
    world.restore(save);
    return world;
  }

  /**
   * Replaces the layout, the speed and the state with a save's. What the rules no longer have (a
   * building, an item, a recipe) is left out, and so is what no longer fits where it stood. The
   * buildings get new handles, and `state` is a new object: a copy ticked elsewhere has to be
   * replaced with it, not synced.
   */
  restore(save: FactorySave): void {
    if (save.version !== SAVE_VERSION) {
      throw new Error(`Unknown factory save version ${save.version}`);
    }
    const { layout, rules } = this;
    layout.clear();
    this.pins.clear();
    this.moves.length = 0;
    const known = (item: ItemId | null | undefined): item is ItemId =>
      item != null && rules.items.has(item);
    const buildings: Snapshot['buildings'] = new Map();
    for (const saved of [...save.buildings].sort((a, b) => a.handle - b.handle)) {
      const def = rules.buildings.get(saved.id);
      if (!def || !layout.canPlace(saved.id, saved, saved.rot).ok) continue;
      const handle = layout.place(saved.id, saved, saved.rot);
      const role = def.role;
      if (role?.kind === 'miner' && role.yields.some((y) => y.item === saved.mined)) {
        layout.setMinedItem(handle, saved.mined!);
      }
      saved.outputs?.forEach((item, port) => {
        if (port < def.outputs.length && known(item) && rules.items.get(item)!.solid) {
          layout.setOutputItem(handle, port, item);
        }
      });
      if (saved.pinned != null && role?.kind === 'crafter' && role.recipes.includes(saved.pinned)) {
        this.setRecipe(handle, saved.pinned);
      }
      if (saved.state) {
        const state = saved.state;
        buildings.set(handle, {
          ...state,
          slots: state.slots.filter((stack) => known(stack.item)),
          fuel: known(state.fuel) ? state.fuel : null,
        });
      }
    }
    for (const cell of save.cells) {
      layout.placeBelt([cell], { start: cell.inDir, end: cell.outDir }, cell.layer);
    }
    this.speed = save.speed;
    this.recompile({
      tick: save.tick,
      depot: new Map(save.depot.filter(([item]) => known(item))),
      belt: save.belt.filter((entry) => known(entry.item)),
      buildings,
    });
    this.sync();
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

type ItemMove =
  | { readonly kind: 'give'; readonly item: ItemId; readonly count: number }
  | {
      readonly kind: 'fill';
      readonly handle: BuildingHandle;
      readonly slot: number;
      readonly count: number;
    }
  | { readonly kind: 'collect'; readonly handle: BuildingHandle; readonly slot: number };

// A move between the depot and a building slot; a building not compiled yet, or a slot it does
// not have, moves nothing
function applyMove(world: FactoryWorld, move: ItemMove): void {
  const { graph: g, state: s } = world;
  if (move.kind === 'give') {
    const item = g.itemIndex.get(move.item)!;
    s.depot[item] = Math.min(g.depotLimit, s.depot[item] + move.count);
    return;
  }
  const b = world.buildingIndex(move.handle);
  if (b < 0 || move.slot < 0 || move.slot >= g.inSlotCount[b] + g.outSlotCount[b]) return;
  const slot = g.slotStart[b] + move.slot;
  const item = s.slotItem[slot];
  if (item < 0) return;
  if (move.kind === 'fill') {
    if (move.slot >= g.inSlotCount[b] || g.slotItemInit[slot] < 0) return;
    const limit = g.slotLimit[b] || g.stackLimit[item];
    const count = Math.min(move.count, s.depot[item], limit - s.slotCount[slot]);
    if (count <= 0) return;
    s.depot[item] -= count;
    s.slotCount[slot] += count;
  } else {
    const count = Math.min(s.slotCount[slot], g.depotLimit - s.depot[item]);
    s.slotCount[slot] -= count;
    s.depot[item] += count;
    // A storage slot holds no item once empty
    if (s.slotCount[slot] === 0 && g.slotItemInit[slot] < 0) s.slotItem[slot] = -1;
  }
}

const SAVE_VERSION = 1;

/** A world as plain JSON (`FactoryWorld.save`): what it is built of and how far it has run. */
export interface FactorySave {
  readonly version: number;
  readonly speed: FactorySpeed;
  readonly buildings: readonly SavedBuilding[];
  /** Belt and pipe cells. */
  readonly cells: readonly PlacedBelt[];
  readonly tick: number;
  readonly depot: readonly (readonly [ItemId, number])[];
  readonly belt: readonly SavedBeltItem[];
}

export interface SavedBuilding {
  readonly handle: BuildingHandle;
  readonly id: string;
  readonly x: number;
  readonly z: number;
  readonly rot: Rotation;
  readonly mined?: ItemId;
  readonly outputs?: readonly (ItemId | null)[];
  readonly pinned: string | null;
  /** Absent for a building placed after the last sync. */
  readonly state?: SavedBuildingState;
}

/** A belt item: its line cell (`lineCellKey`), distance to the cell's exit edge, item. */
export interface SavedBeltItem {
  readonly cell: number;
  readonly within: number;
  readonly item: ItemId;
}

export interface SavedBuildingState {
  readonly slots: readonly { readonly item: ItemId; readonly count: number }[];
  readonly active: string | null;
  readonly pinned: string | null;
  readonly last: string | null;
  readonly progress: number;
  readonly transferTimer: number;
  readonly cursor: number;
  /** A generator's burning fuel item. */
  readonly fuel: ItemId | null;
}

interface Snapshot {
  tick: number;
  depot: Map<ItemId, number>;
  belt: SavedBeltItem[];
  buildings: Map<BuildingHandle, SavedBuildingState>;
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
