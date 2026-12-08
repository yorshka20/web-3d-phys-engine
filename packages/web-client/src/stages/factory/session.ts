import type { FactoryComponent } from '@ecs/components/factory/FactoryComponent';
import {
  type BuildingHandle,
  type BeltEnds,
  type Cell,
  footprintSize,
  type PlaceCheck,
  type Rotation,
  STATUS_BLOCKED,
  STATUS_WORKING,
  turn,
} from '@factory/index';
import type { HGRPAssetSet } from '@hgrp/assets/assetSet';
import type { HGRPFactoryCatalog } from '@hgrp/formats/factory';
import { createStore, type StoreApi } from 'zustand/vanilla';

export type FactoryTool =
  | { readonly kind: 'select' }
  | { readonly kind: 'build'; readonly building: string }
  | { readonly kind: 'belt' }
  | { readonly kind: 'erase' };

export interface FactoryStack {
  readonly item: string;
  readonly count: number;
}

/** The selected building as the inspector shows it, sampled a few times a second. */
export interface FactoryInspection {
  readonly handle: BuildingHandle;
  readonly building: string;
  readonly role: 'crafter' | 'miner' | 'storage';
  readonly status: 'idle' | 'working' | 'blocked';
  readonly recipe?: string;
  /** Of the running recipe or mining period, 0..1 */
  readonly progress: number;
  readonly recipes: readonly string[];
  readonly pinned?: string;
  readonly contents: readonly FactoryStack[];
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
  readonly selected?: BuildingHandle;
  readonly inspection?: FactoryInspection;
  readonly paused: boolean;
  readonly tick: number;
}

const INSPECT_INTERVAL_MS = 200;

/**
 * One factory stage's player state and actions: the tool in hand, the placement preview, the
 * selection. The UI reads `store`; the pointer handlers and the UI call the actions. Owned by
 * the stage, which disposes it.
 */
export class FactorySession {
  readonly store: StoreApi<FactoryUIState> = createStore<FactoryUIState>()(() => ({
    ready: false,
    editing: false,
    view: 'normal',
    tool: { kind: 'select' },
    rotation: 0,
    paused: false,
    tick: 0,
  }));
  catalog?: HGRPFactoryCatalog;
  private factory?: FactoryComponent;
  private assets?: HGRPAssetSet;
  private readonly images = new Map<string, Promise<string>>();
  private hover?: Cell;
  private beltStart?: Cell;
  private readonly sampler = window.setInterval(() => this.inspect(), INSPECT_INTERVAL_MS);

  attach(factory: FactoryComponent, catalog: HGRPFactoryCatalog, assets: HGRPAssetSet): void {
    this.factory = factory;
    this.catalog = catalog;
    this.assets = assets;
    this.store.setState({ ready: true });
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
    if (!editing) this.setTool({ kind: 'select' });
  }

  setView(view: FactoryView): void {
    this.store.setState({ view });
  }

  setTool(tool: FactoryTool): void {
    if (tool.kind !== 'select' && !this.store.getState().editing) return;
    this.beltStart = undefined;
    this.store.setState({ tool, blocked: undefined });
    this.updatePreview();
  }

  rotate(): void {
    if (!this.store.getState().editing) return;
    this.store.setState({ rotation: turn(this.store.getState().rotation, 1) });
    this.updatePreview();
  }

  /** Esc: drop the belt being laid, or with none, put the tool down. */
  cancel(): void {
    if (this.beltStart) {
      this.beltStart = undefined;
      this.updatePreview();
    } else {
      this.setTool({ kind: 'select' });
    }
  }

  togglePause(): void {
    if (!this.factory) return;
    this.factory.paused = !this.factory.paused;
    this.store.setState({ paused: this.factory.paused });
  }

  select(handle: BuildingHandle | undefined): void {
    this.store.setState({ selected: handle });
    this.inspect();
  }

  setRecipe(recipe: string | null): void {
    const { selected, editing } = this.store.getState();
    if (!this.factory || selected === undefined || !editing) return;
    this.factory.factory.setRecipe(selected, recipe);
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
    const { tool, rotation } = this.store.getState();
    switch (tool.kind) {
      case 'select': {
        const occupant = factory.layout.occupantAt(cell);
        this.select(occupant && 'handle' in occupant ? occupant.handle : undefined);
        break;
      }
      case 'build': {
        const origin = this.buildOrigin(tool.building, cell, rotation);
        if (factory.layout.canPlace(tool.building, origin, rotation).ok) {
          factory.layout.place(tool.building, origin, rotation);
        }
        break;
      }
      case 'belt': {
        // The first click starts the belt, the second lays it up to there
        if (!this.beltStart) {
          this.beltStart = cell;
          break;
        }
        const belts = this.beltTo(cell);
        if (belts) factory.layout.placeBelt(belts.path, belts.ends);
        this.beltStart = undefined;
        break;
      }
      case 'erase': {
        const occupant = factory.layout.occupantAt(cell);
        if (
          occupant &&
          'handle' in occupant &&
          occupant.handle === this.store.getState().selected
        ) {
          this.select(undefined);
        }
        factory.layout.remove(cell);
        break;
      }
    }
    this.updatePreview();
  }

  /** Where a building goes when the pointer is on `cell`: its footprint centred there. */
  private buildOrigin(building: string, cell: Cell, rotation: Rotation): Cell {
    const def = this.factory!.factory.rules.buildings.get(building)!;
    const [width, depth] = footprintSize(def.footprint[0], def.footprint[1], rotation);
    return { x: cell.x - Math.floor((width - 1) / 2), z: cell.z - Math.floor((depth - 1) / 2) };
  }

  // The belt being laid (a single cell before it starts): an L from its start (along x, then
  // z) to `end`, turning onto a building's output port at its start and into an input port at
  // its end
  private beltTo(end: Cell): { path: Cell[]; ends: BeltEnds } | undefined {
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
      ends: { start: layout.outputInto(start) ?? facing, end: layout.inputFrom(end) },
    };
  }

  private updatePreview(): void {
    const component = this.factory;
    if (!component) return;
    const { tool, rotation } = this.store.getState();
    const cell = this.hover;
    component.preview = undefined;
    let blocked: FactoryUIState['blocked'];
    if (cell && tool.kind === 'build') {
      const def = component.factory.rules.buildings.get(tool.building);
      if (def) {
        const origin = this.buildOrigin(tool.building, cell, rotation);
        const check = component.factory.layout.canPlace(tool.building, origin, rotation);
        if (!check.ok) blocked = check.reason;
        const [width, depth] = footprintSize(def.footprint[0], def.footprint[1], rotation);
        component.preview = {
          buildings: [{ def, ...origin, rot: rotation, width, depth }],
          belts: [],
        };
      }
    } else if (cell && tool.kind === 'belt') {
      const belts = this.beltTo(cell);
      const planned = belts && component.factory.layout.planBelt(belts.path, belts.ends);
      component.preview = { buildings: [], belts: planned ?? [] };
    }
    if (blocked !== this.store.getState().blocked) this.store.setState({ blocked });
  }

  private inspect(): void {
    const component = this.factory;
    if (!component) return;
    const { factory } = component;
    const tick = factory.state.tick;
    const { selected } = this.store.getState();
    const building = selected === undefined ? undefined : factory.layout.buildings.get(selected);
    if (!building) {
      this.store.setState({ tick, inspection: undefined, selected: undefined });
      return;
    }
    const index = factory.buildingIndex(building.handle);
    // Placed and not compiled yet: the GPU has not taken the edit
    if (index < 0) return;
    const { graph, state } = factory;
    const role = building.def.role;
    const recipeIndex = state.activeRecipe[index];
    const recipe = recipeIndex >= 0 ? graph.recipes[recipeIndex] : undefined;
    const duration =
      role.kind === 'miner'
        ? graph.minerPeriod[index]
        : recipe
          ? graph.recipeDuration[recipeIndex]
          : 0;
    const pinnedIndex = state.pinnedRecipe[index];
    const status = state.status[index];
    this.store.setState({
      tick,
      inspection: {
        handle: building.handle,
        building: building.def.id,
        role: role.kind,
        status:
          status === STATUS_WORKING ? 'working' : status === STATUS_BLOCKED ? 'blocked' : 'idle',
        recipe,
        progress: duration > 0 ? Math.min(1, state.progress[index] / duration) : 0,
        recipes: role.kind === 'crafter' ? role.recipes : [],
        pinned: pinnedIndex >= 0 ? graph.recipes[pinnedIndex] : undefined,
        contents: [...factory.contents(building.handle)].map(([item, count]) => ({ item, count })),
      },
    });
  }
}
