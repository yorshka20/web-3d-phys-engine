import type { FactoryComponent } from '@ecs/components/factory/FactoryComponent';
import {
  type BuildingHandle,
  type BuildingPlacement,
  type BeltEnds,
  blueprintFits,
  buildBlueprint,
  captureBlueprint,
  type Cell,
  cellKey,
  DIR_X,
  DIR_Z,
  type FactoryBlueprint,
  type FactoryInspection,
  type FactoryLayout,
  type FactorySave,
  type FactorySpeed,
  FactoryWorld,
  type Layer,
  footprintSize,
  inspectBuilding,
  type PlaceCheck,
  placeBlueprint,
  type PlacedBlueprint,
  type PlacedBelt,
  type PlacedBuilding,
  type PlacedPort,
  type Rotation,
  turn,
  turnBlueprint,
} from '@factory/index';
import type { FactoryCameraViews } from './camera';
import { itemRanks } from './items';
import type { HGRPAssetSet } from '@hgrp/assets/assetSet';
import type { HGRPFactoryCatalog } from '@hgrp/formats/factory';
import { createJSONStorage, persist } from 'zustand/middleware';
import { createStore, type StoreApi } from 'zustand/vanilla';

export type FactoryTool =
  | { readonly kind: 'select' }
  | { readonly kind: 'build'; readonly building: string }
  | { readonly kind: 'belt' }
  | { readonly kind: 'pipe' }
  | { readonly kind: 'erase' }
  /** The copied blueprint, put down where the pointer is */
  | { readonly kind: 'paste' };

export interface FactoryStack {
  readonly item: string;
  readonly count: number;
}

/** A port of the selected building, where it is drawn: its number among its inputs or outputs. */
export interface FactoryPortMark {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly input: boolean;
  readonly number: number;
}

/** 'build': straight down on the grid; 'normal': the player turns and moves the camera. */
export type FactoryView = 'build' | 'normal';

export interface FactoryUIState {
  readonly ready: boolean;
  /** The layout and recipes change only while editing; otherwise the factory is only viewed */
  readonly editing: boolean;
  readonly view: FactoryView;
  readonly error?: string;
  readonly tool: FactoryTool;
  readonly rotation: Rotation;
  /** Why the build under the pointer cannot go there */
  readonly blocked?: Exclude<PlaceCheck, { ok: true }>['reason'];
  /** The one building selected, which the inspector shows */
  readonly selected?: BuildingHandle;
  /** How many buildings and belt cells are selected */
  readonly selectionSize: number;
  /** How many buildings and belt cells the clipboard holds */
  readonly clipboardSize: number;
  readonly inspection?: FactoryInspection;
  /** What the depot holds, in the items' fixed order */
  readonly depot: readonly FactoryStack[];
  readonly paused: boolean;
  readonly tick: number;
  /** The buildings on the digit keys 1–9; kept across visits */
  readonly hotbar: readonly (string | null)[];
  /** The building menu, open; picking in it fills `slot` when there is one */
  readonly menu?: { readonly slot?: number };
  /** The menu that puts any item in the depot, open */
  readonly itemMenu: boolean;
  readonly speed: FactorySpeed;
  /** When the factory in local storage was saved (ms since the epoch) */
  readonly savedAt?: number;
}

export const HOTBAR_SLOTS = 9;

const SAVE_KEY = 'factory-save';

interface StoredFactory {
  readonly savedAt: number;
  readonly world: FactorySave;
}

const INSPECT_INTERVAL_MS = 200;

/**
 * One factory stage's player state and actions: the tool in hand, the placement preview, the
 * selection. The UI reads `store`; the pointer handlers and the UI call the actions. Owned by
 * the stage, which disposes it.
 */
export class FactorySession {
  readonly store: StoreApi<FactoryUIState> = createStore<FactoryUIState>()(
    persist(
      (): FactoryUIState => ({
        ready: false,
        editing: false,
        view: 'normal',
        tool: { kind: 'select' },
        rotation: 0,
        selectionSize: 0,
        clipboardSize: 0,
        depot: [],
        itemMenu: false,
        paused: false,
        tick: 0,
        hotbar: Array<string | null>(HOTBAR_SLOTS).fill(null),
        speed: { belt: 1, craft: 1 },
      }),
      {
        name: 'factory-hotbar',
        storage: createJSONStorage(() => localStorage),
        partialize: (state) => ({ hotbar: state.hotbar }),
      },
    ),
  );
  catalog?: HGRPFactoryCatalog;
  /** Every item's place in the fixed order items are listed in (`itemRanks`) */
  itemRanks = new Map<string, number>();
  /** The camera the pointer drives; set while the stage's input is installed */
  camera?: FactoryCameraViews;
  private factory?: FactoryComponent;
  private assets?: HGRPAssetSet;
  private readonly images = new Map<string, Promise<string>>();
  private hover?: Cell;
  /** The selection: building handles, and belt and pipe cells by `cellKey` */
  private readonly selection = { buildings: new Set<BuildingHandle>(), belts: new Set<number>() };
  private clipboard?: FactoryBlueprint;
  /** The selection being dragged: the cell the drag started on, and the selection copied */
  private moving?: { readonly from: Cell; readonly blueprint: FactoryBlueprint };
  private beltStart?: Cell;
  private starter?: (world: FactoryWorld) => void;
  private readonly sampler = window.setInterval(() => this.inspect(), INSPECT_INTERVAL_MS);

  /**
   * `starter` lays what a new factory starts with; the factory is expected to hold the saved
   * one already when there is one (`loadSaved`).
   */
  attach(
    factory: FactoryComponent,
    catalog: HGRPFactoryCatalog,
    assets: HGRPAssetSet,
    starter: (world: FactoryWorld) => void,
  ): void {
    this.factory = factory;
    this.catalog = catalog;
    this.assets = assets;
    this.starter = starter;
    this.itemRanks = itemRanks(catalog);
    // A slot naming a building this factory does not have is empty
    const hotbar = this.store
      .getState()
      .hotbar.map((id) => (id && factory.factory.rules.buildings.has(id) ? id : null));
    this.store.setState({
      ready: true,
      hotbar,
      speed: factory.factory.speed,
      savedAt: this.stored()?.savedAt,
    });
  }

  /**
   * Builds `world` from the factory in local storage; false when there is none, or it does
   * not load, and `world` is as it was.
   */
  loadSaved(world: FactoryWorld): boolean {
    const save = this.validSave(world);
    if (!save) return false;
    world.restore(save);
    return true;
  }

  /** The running factory into local storage: its layout, depot and running state. */
  save(): void {
    if (!this.factory) return;
    const stored: StoredFactory = { savedAt: Date.now(), world: this.factory.factory.save() };
    try {
      localStorage.setItem(SAVE_KEY, JSON.stringify(stored));
      this.store.setState({ savedAt: stored.savedAt });
    } catch (error) {
      console.error('[factory] the factory was not saved', error);
    }
  }

  /** The factory in local storage in place of the running one. */
  load(): void {
    const save = this.factory && this.validSave(this.factory.factory);
    if (save) this.replaceWith(save);
  }

  /** The running factory back to what a new one starts with; the saved one stays. */
  reset(): void {
    const component = this.factory;
    if (!component || !this.starter) return;
    const { rules, options } = component.factory;
    const fresh = new FactoryWorld(rules, options);
    this.starter(fresh);
    this.replaceWith(fresh.save());
  }

  private stored(): StoredFactory | undefined {
    const text = localStorage.getItem(SAVE_KEY);
    return text ? (JSON.parse(text) as StoredFactory) : undefined;
  }

  // The stored save once it has loaded into a world of `like`'s rules: a save that does not
  // load leaves the world it would go into untouched
  private validSave(like: FactoryWorld): FactorySave | undefined {
    try {
      const save = this.stored()?.world;
      if (!save) return undefined;
      return FactoryWorld.load(like.rules, like.options, save).save();
    } catch (error) {
      console.warn('[factory] the saved factory does not load', error);
      return undefined;
    }
  }

  private replaceWith(save: FactorySave): void {
    const component = this.factory!;
    component.restore(save);
    this.beltStart = undefined;
    this.setSelection([], []);
    this.updatePreview();
    this.store.setState({ speed: component.factory.speed });
  }

  fail(error: unknown): void {
    this.store.setState({ error: error instanceof Error ? error.message : String(error) });
  }

  dispose(): void {
    window.clearInterval(this.sampler);
    for (const url of this.images.values()) void url.then(URL.revokeObjectURL, () => {});
  }

  /** An object URL of a factory image (a building icon, the item atlas) for the UI. */
  imageUrl(path: string): Promise<string> {
    let url = this.images.get(path);
    if (!url) {
      const source = this.assets?.file(`_factory/${path}`);
      url = source
        ? source
            .read()
            .then((bytes) => URL.createObjectURL(new Blob([bytes as Uint8Array<ArrayBuffer>])))
        : Promise.reject(new Error(`no factory image ${path}`));
      this.images.set(path, url);
    }
    return url;
  }

  /** The buildings the player can place, in the catalog's order. */
  placeable(): string[] {
    return this.factory ? [...this.factory.factory.rules.buildings.keys()] : [];
  }

  setEditing(editing: boolean): void {
    this.store.setState({ editing });
    if (!editing) {
      this.closeMenu();
      this.setTool({ kind: 'select' });
    }
  }

  /** A digit key or a click on a hotbar slot: its building in hand, or with none, the menu to pick one. */
  useSlot(slot: number): void {
    if (!this.store.getState().editing) return;
    const building = this.store.getState().hotbar[slot];
    if (building) this.setTool({ kind: 'build', building });
    else this.openMenu(slot);
  }

  clearSlot(slot: number): void {
    const hotbar = [...this.store.getState().hotbar];
    hotbar[slot] = null;
    this.store.setState({ hotbar });
  }

  openMenu(slot?: number): void {
    if (!this.store.getState().editing) return;
    this.store.setState({ menu: { slot } });
  }

  closeMenu(): void {
    this.store.setState({ menu: undefined });
  }

  /** A building picked in the menu: into the slot it was opened for, and in hand. */
  pick(building: string): void {
    const { menu } = this.store.getState();
    if (menu?.slot !== undefined) {
      const hotbar = [...this.store.getState().hotbar];
      hotbar[menu.slot] = building;
      this.store.setState({ hotbar });
    }
    this.closeMenu();
    this.setTool({ kind: 'build', building });
  }

  openItemMenu(): void {
    this.store.setState({ itemMenu: true });
  }

  closeItemMenu(): void {
    this.store.setState({ itemMenu: false });
  }

  /** Input `slot` of the selected building filled from the depot. */
  fillSlot(slot: number): void {
    const { selected } = this.store.getState();
    if (selected === undefined) return;
    this.factory?.factory.fill(selected, slot, Number.MAX_SAFE_INTEGER);
  }

  /** What `slot` of the selected building holds, into the depot. */
  collectSlot(slot: number): void {
    const { selected } = this.store.getState();
    if (selected !== undefined) this.factory?.factory.collect(selected, slot);
  }

  /** `count` of an item into the depot, from the next tick. */
  give(item: string, count: number): void {
    this.factory?.factory.give(item, count);
  }

  /** How much faster than authored the belts run and the machines work. */
  setSpeed(speed: Partial<FactorySpeed>): void {
    if (!this.factory) return;
    const next = { ...this.store.getState().speed, ...speed };
    this.factory.factory.speed = next;
    this.store.setState({ speed: next });
  }

  setView(view: FactoryView): void {
    this.store.setState({ view });
  }

  resetCamera(): void {
    this.camera?.reset(this.store.getState().view);
  }

  setTool(tool: FactoryTool): void {
    if (tool.kind !== 'select' && !this.store.getState().editing) return;
    this.beltStart = undefined;
    this.store.setState({ tool, blocked: undefined });
    this.updatePreview();
  }

  /** R: turn what is in hand, or with the selection tool, the selection where it stands. */
  rotate(): void {
    const { editing, tool, selectionSize } = this.store.getState();
    if (!editing) return;
    if (tool.kind === 'select' && selectionSize > 0) {
      this.rotateSelection();
      return;
    }
    this.store.setState({ rotation: turn(this.store.getState().rotation, 1) });
    this.updatePreview();
  }

  /**
   * Esc: close the menu, drop the belt being laid, put the tool down, or with the selection tool
   * already in hand, clear the selection.
   */
  cancel(): void {
    if (this.moving) {
      this.moving = undefined;
      this.updatePreview();
    } else if (this.store.getState().itemMenu) {
      this.closeItemMenu();
    } else if (this.store.getState().menu) {
      this.closeMenu();
    } else if (this.beltStart) {
      this.beltStart = undefined;
      this.updatePreview();
    } else if (this.store.getState().tool.kind !== 'select') {
      this.setTool({ kind: 'select' });
    } else {
      this.setSelection([], []);
    }
  }

  togglePause(): void {
    if (!this.factory) return;
    this.factory.paused = !this.factory.paused;
    this.store.setState({ paused: this.factory.paused });
  }

  /**
   * Selects what of the layout stands inside an area: a building whose footprint centre does,
   * a belt whose cell does. Only while editing.
   */
  selectArea(inside: (x: number, z: number) => boolean): void {
    const layout = this.factory?.factory.layout;
    if (!layout || !this.store.getState().editing) return;
    const buildings = [...layout.buildings.values()].filter((b) =>
      inside(b.x + (b.width - 1) / 2, b.z + (b.depth - 1) / 2),
    );
    const belts = [...layout.belts.values(), ...layout.pipes.values()].filter((b) =>
      inside(b.x, b.z),
    );
    this.setSelection(
      buildings.map((b) => b.handle),
      belts.map((b) => cellKey(b.x, b.z)),
    );
  }

  /** Ctrl / Cmd + C: the selection into the clipboard. */
  copy(): void {
    const factory = this.factory?.factory;
    const { buildings, belts } = this.selected();
    if (!factory || buildings.length + belts.length === 0) return;
    this.clipboard = captureBlueprint(factory, buildings, belts);
    this.store.setState({ clipboardSize: buildings.length + belts.length });
  }

  /** Ctrl / Cmd + V: the clipboard in hand, turned as it was copied. */
  paste(): void {
    if (!this.clipboard || !this.store.getState().editing) return;
    this.store.setState({ rotation: 0 });
    this.setTool({ kind: 'paste' });
  }

  /**
   * X: put the remove tool down when it is in hand; otherwise remove what is selected, or with
   * nothing selected, take the remove tool.
   */
  removeSelectedOrErase(): void {
    const layout = this.factory?.factory.layout;
    const { editing, tool } = this.store.getState();
    if (!layout || !editing) return;
    if (tool.kind === 'erase') {
      this.setTool({ kind: 'select' });
      return;
    }
    const { buildings, belts } = this.selected();
    if (buildings.length + belts.length === 0) {
      this.setTool({ kind: 'erase' });
      return;
    }
    for (const cell of [...buildings, ...belts]) layout.remove(cell);
    this.setSelection([], []);
    this.updatePreview();
  }

  // A quarter turn about the selection's anchor; when the turned selection does not fit, it
  // stays as it was
  private rotateSelection(): void {
    const factory = this.factory?.factory;
    const { buildings, belts } = this.selected();
    if (!factory) return;
    const { layout, rules } = factory;
    const copied = captureBlueprint(factory, buildings, belts);
    for (const cell of [...buildings, ...belts]) layout.remove(cell);
    const turned = placeBlueprint(turnBlueprint(copied, rules, 1), rules, copied.anchor);
    const placed = blueprintFits(layout, turned)
      ? turned
      : placeBlueprint(copied, rules, copied.anchor);
    this.select(buildBlueprint(this.factory!.factory, placed));
    this.updatePreview();
  }

  private selected(): { buildings: PlacedBuilding[]; belts: PlacedBelt[] } {
    const layout = this.factory?.factory.layout;
    if (!layout) return { buildings: [], belts: [] };
    const buildings: PlacedBuilding[] = [];
    for (const handle of this.selection.buildings) {
      const building = layout.buildings.get(handle);
      if (building) buildings.push(building);
    }
    const belts: PlacedBelt[] = [];
    for (const key of this.selection.belts) {
      const belt = layout.belts.get(key) ?? layout.pipes.get(key);
      if (belt) belts.push(belt);
    }
    return { buildings, belts };
  }

  private select(built: { buildings: BuildingHandle[]; belts: number[] }): void {
    this.setSelection(built.buildings, built.belts);
  }

  private setSelection(buildings: Iterable<BuildingHandle>, belts: Iterable<number>): void {
    this.selection.buildings = new Set(buildings);
    this.selection.belts = new Set(belts);
    this.showSelection();
  }

  // What of the selection the layout still has: drawn, counted, and the inspector's building
  // when it is the one thing selected
  private showSelection(): void {
    const selected = this.selected();
    this.selection.buildings = new Set(selected.buildings.map((b) => b.handle));
    this.selection.belts = new Set(selected.belts.map((b) => cellKey(b.x, b.z)));
    const size = selected.buildings.length + selected.belts.length;
    if (this.factory) {
      const { layout } = this.factory.factory;
      this.factory.selection =
        size > 0
          ? {
              buildings: selected.buildings,
              belts: [
                ...selected.belts,
                ...selected.buildings.flatMap((building) => portCells(layout, building)),
              ],
            }
          : undefined;
    }
    const sole =
      selected.buildings.length === 1 && selected.belts.length === 0
        ? selected.buildings[0].handle
        : undefined;
    this.store.setState({ selectionSize: size, selected: sole });
    this.inspect();
  }

  setRecipe(recipe: string | null): void {
    const { selected, editing } = this.store.getState();
    if (!this.factory || selected === undefined || !editing) return;
    this.factory.factory.setRecipe(selected, recipe);
    this.inspect();
  }

  /** The selected miner mines `item`. */
  setMinedItem(item: string): void {
    const { selected, editing } = this.store.getState();
    if (!this.factory || selected === undefined || !editing) return;
    this.factory.factory.layout.setMinedItem(selected, item);
    this.inspect();
  }

  /** Output `port` of the selected building gives (a depot door) or sends only `item`, or with null, nothing (a depot door) or anything. */
  setOutputItem(port: number, item: string | null): void {
    const { selected, editing } = this.store.getState();
    if (!this.factory || selected === undefined || !editing) return;
    this.factory.factory.layout.setOutputItem(selected, port, item);
    this.inspect();
  }

  pointerMove(cell: Cell | undefined): void {
    this.hover = cell;
    this.updatePreview();
  }

  /** A left click on `cell`: what the tool in hand does there. */
  click(cell: Cell): void {
    const factory = this.factory?.factory;
    if (!factory) return;
    // A click in the scene while the menu is open only closes it
    if (this.store.getState().menu) {
      this.closeMenu();
      return;
    }
    const { tool, rotation } = this.store.getState();
    switch (tool.kind) {
      case 'select': {
        const occupant = factory.layout.occupantAt(cell);
        if (!occupant) this.setSelection([], []);
        else if ('handle' in occupant) this.setSelection([occupant.handle], []);
        else this.setSelection([], [cellKey(occupant.x, occupant.z)]);
        break;
      }
      case 'build': {
        const origin = this.buildOrigin(tool.building, cell, rotation);
        if (factory.layout.canPlace(tool.building, origin, rotation).ok) {
          factory.layout.place(tool.building, origin, rotation);
        }
        break;
      }
      case 'belt':
      case 'pipe': {
        // The first click starts the belt (or pipe), the second lays it up to there
        if (!this.beltStart) {
          this.beltStart = cell;
          break;
        }
        const belts = this.beltTo(cell, tool.kind);
        if (belts) factory.layout.placeBelt(belts.path, belts.ends, tool.kind);
        this.beltStart = undefined;
        break;
      }
      case 'erase':
        factory.layout.remove(cell);
        this.showSelection();
        break;
      case 'paste': {
        const placed = this.pasteAt(cell);
        if (placed && !this.blocks(placed)) buildBlueprint(factory, placed);
        break;
      }
    }
    this.updatePreview();
  }

  // The clipboard put down with its anchor on `cell`, turned by the rotation in hand
  private pasteAt(cell: Cell): PlacedBlueprint | undefined {
    const rules = this.factory?.factory.rules;
    if (!this.clipboard || !rules) return undefined;
    const { rotation } = this.store.getState();
    return placeBlueprint(turnBlueprint(this.clipboard, rules, rotation), rules, cell);
  }

  // A blueprint goes down whole or not at all: on free cells only, or with `own`, on cells
  // the selection holds too (it is the selection being moved)
  private blocks(placed: PlacedBlueprint, own = false): boolean {
    return !blueprintFits(
      this.factory!.factory.layout,
      placed,
      own
        ? (occupant) =>
            'handle' in occupant
              ? this.selection.buildings.has(occupant.handle)
              : this.selection.belts.has(cellKey(occupant.x, occupant.z))
        : undefined,
    );
  }

  /**
   * A drag from `cell` starts moving the selection, when `cell` holds part of it: the selection
   * follows the pointer as a preview until `endMove`.
   */
  startMove(cell: Cell): boolean {
    const factory = this.factory?.factory;
    const occupant = factory?.layout.occupantAt(cell);
    if (!factory || !occupant || !this.store.getState().editing) return false;
    const held =
      'handle' in occupant
        ? this.selection.buildings.has(occupant.handle)
        : this.selection.belts.has(cellKey(occupant.x, occupant.z));
    if (!held) return false;
    const { buildings, belts } = this.selected();
    this.moving = { from: cell, blueprint: captureBlueprint(factory, buildings, belts) };
    this.updatePreview();
    return true;
  }

  /** Drops the selection being moved at `cell`, if it fits there; without a cell, leaves it. */
  endMove(cell: Cell | undefined): void {
    const moving = this.moving;
    this.moving = undefined;
    const placed = moving && cell && this.moveTo(moving, cell);
    if (
      placed &&
      (cell.x !== moving.from.x || cell.z !== moving.from.z) &&
      !this.blocks(placed, true)
    ) {
      const layout = this.factory!.factory.layout;
      const { buildings, belts } = this.selected();
      for (const item of [...buildings, ...belts]) layout.remove(item);
      this.select(buildBlueprint(this.factory!.factory, placed));
    }
    this.updatePreview();
  }

  private moveTo(moving: NonNullable<FactorySession['moving']>, cell: Cell): PlacedBlueprint {
    const { anchor } = moving.blueprint;
    return placeBlueprint(moving.blueprint, this.factory!.factory.rules, {
      x: anchor.x + cell.x - moving.from.x,
      z: anchor.z + cell.z - moving.from.z,
    });
  }

  /** Where a building goes when the pointer is on `cell`: its footprint centred there. */
  private buildOrigin(building: string, cell: Cell, rotation: Rotation): Cell {
    const def = this.factory!.factory.rules.buildings.get(building)!;
    const [width, depth] = footprintSize(def.footprint[0], def.footprint[1], rotation);
    return { x: cell.x - Math.floor((width - 1) / 2), z: cell.z - Math.floor((depth - 1) / 2) };
  }

  // The belt (or pipe) being laid (a single cell before it starts): an L from its start (along
  // x, then z) to `end`, joining at its ends the belts (pipes) and ports of its layer it meets.
  // Items run from the first click to the second: a belt laid the wrong way joins nothing
  private beltTo(end: Cell, layer: Layer): { path: Cell[]; ends: BeltEnds } | undefined {
    const start = this.beltStart ?? end;
    const layout = this.factory?.factory.layout;
    if (!start || !layout) return undefined;
    const path: Cell[] = [start];
    let { x, z } = start;
    while (x !== end.x) path.push({ x: (x += Math.sign(end.x - x)), z });
    while (z !== end.z) path.push({ x, z: (z += Math.sign(end.z - z)) });
    // A single cell off any port faces the way the player has turned the tool
    const facing = path.length === 1 ? this.store.getState().rotation : undefined;
    return {
      path,
      ends: {
        start: layout.entryInto(start, layer) ?? facing,
        end: layout.exitFrom(end, layer),
      },
    };
  }

  private updatePreview(): void {
    const component = this.factory;
    if (!component) return;
    const { tool, rotation } = this.store.getState();
    const cell = this.hover;
    component.preview = undefined;
    let blocked: FactoryUIState['blocked'];
    if (cell && this.moving) {
      const placed = this.moveTo(this.moving, cell);
      const blocks = this.blocks(placed, true);
      if (blocks) blocked = 'occupied';
      component.preview = { ...placed, blocked: blocks };
    } else if (cell && tool.kind === 'build') {
      const def = component.factory.rules.buildings.get(tool.building);
      if (def) {
        const origin = this.buildOrigin(tool.building, cell, rotation);
        const check = component.factory.layout.canPlace(tool.building, origin, rotation);
        if (!check.ok) blocked = check.reason;
        const [width, depth] = footprintSize(def.footprint[0], def.footprint[1], rotation);
        const building = { def, ...origin, rot: rotation, width, depth };
        const belts = portCells(component.factory.layout, building);
        component.preview = { buildings: [building], belts, blocked: !check.ok };
      }
    } else if (cell && tool.kind === 'paste') {
      const placed = this.pasteAt(cell);
      if (placed) {
        const blocks = this.blocks(placed);
        if (blocks) blocked = 'occupied';
        component.preview = { ...placed, blocked: blocks };
      }
    } else if (cell && tool.kind === 'erase') {
      // What a click would remove, drawn over itself in the warning tint
      const occupant = component.factory.layout.occupantAt(cell);
      if (occupant) {
        component.preview =
          'handle' in occupant
            ? { buildings: [occupant], belts: [], blocked: true }
            : { buildings: [], belts: [occupant], blocked: true };
      }
    } else if (cell && (tool.kind === 'belt' || tool.kind === 'pipe')) {
      const layer = tool.kind;
      const belts = this.beltTo(cell, layer);
      const planned = belts && component.factory.layout.planBelt(belts.path, belts.ends, layer);
      // A building or the other layer in the way
      const onBuilding = belts?.path.some((c) => {
        const occupant = component.factory.layout.occupantAt(c);
        return occupant !== undefined && ('handle' in occupant || occupant.layer !== layer);
      });
      component.preview = { buildings: [], belts: planned ?? [], blocked: onBuilding };
    }
    if (blocked !== this.store.getState().blocked) this.store.setState({ blocked });
  }

  /**
   * Where the selected building's ports are, a little outside its footprint: what the port
   * numbers are drawn at.
   */
  portMarks(): FactoryPortMark[] {
    const { selected } = this.store.getState();
    const layout = this.factory?.factory.layout;
    const building = selected === undefined ? undefined : layout?.buildings.get(selected);
    if (!layout || !building) return [];
    const mark = (port: PlacedPort, input: boolean, number: number): FactoryPortMark => {
      // An input's cell is entered across its edge opposite `dir`, an output's left across `dir`
      const side = input ? -0.75 : 0.75;
      return {
        x: port.x + side * DIR_X[port.dir],
        y: port.layer === 'pipe' ? (this.factory!.visuals?.pipe.height ?? 1) : 0.3,
        z: port.z + side * DIR_Z[port.dir],
        input,
        number,
      };
    };
    return [
      ...layout.inputPorts(building).map((port, i) => mark(port, true, i + 1)),
      ...layout.outputPorts(building).map((port, i) => mark(port, false, i + 1)),
    ];
  }

  private inspect(): void {
    const component = this.factory;
    if (!component) return;
    const { factory } = component;
    const tick = factory.state.tick;
    const depot = [...factory.depotContents()]
      .map(([item, count]) => ({ item, count }))
      .sort((a, b) => this.compareItems(a.item, b.item));
    const { selected } = this.store.getState();
    if (selected === undefined || !factory.layout.buildings.has(selected)) {
      this.store.setState({ tick, depot, inspection: undefined, selected: undefined });
      return;
    }
    const inspection = inspectBuilding(factory, selected, this.compareItems);
    // Placed and not compiled yet: the GPU has not taken the edit
    if (inspection) this.store.setState({ tick, depot, inspection });
  }

  // The items' fixed order (`itemRanks`)
  private readonly compareItems = (a: string, b: string) =>
    (this.itemRanks.get(a) ?? 0) - (this.itemRanks.get(b) ?? 0);
}

// A cell outside each port, flowing the way the port takes or gives items: which side goes in
// and which comes out
function portCells(layout: FactoryLayout, building: BuildingPlacement): PlacedBelt[] {
  const beside = (port: PlacedPort<BuildingPlacement>, side: 1 | -1): PlacedBelt => ({
    x: port.x + side * DIR_X[port.dir],
    z: port.z + side * DIR_Z[port.dir],
    inDir: port.dir,
    outDir: port.dir,
    layer: port.layer,
  });
  return [
    ...layout.inputPorts(building).map((port) => beside(port, -1)),
    ...layout.outputPorts(building).map((port) => beside(port, 1)),
  ];
}
