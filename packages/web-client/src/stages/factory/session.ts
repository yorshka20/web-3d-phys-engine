import type { FactoryComponent } from '@ecs/components/factory/FactoryComponent';
import {
  type BuildingHandle,
  type BuildingPlacement,
  type BeltEnds,
  type BuildingRole,
  type Cell,
  DIR_X,
  DIR_Z,
  type FactoryLayout,
  type FactorySpeed,
  type Layer,
  footprintSize,
  type PlaceCheck,
  type PlacedBelt,
  type PlacedPort,
  type Rotation,
  STATUS_BLOCKED,
  STATUS_UNPOWERED,
  STATUS_WORKING,
  turn,
} from '@factory/index';
import type { FactoryCameraViews } from './camera';
import type { HGRPAssetSet } from '@hgrp/assets/assetSet';
import type { HGRPFactoryCatalog } from '@hgrp/formats/factory';
import { createJSONStorage, persist } from 'zustand/middleware';
import { createStore, type StoreApi } from 'zustand/vanilla';

export type FactoryTool =
  | { readonly kind: 'select' }
  | { readonly kind: 'build'; readonly building: string }
  | { readonly kind: 'belt' }
  | { readonly kind: 'pipe' }
  | { readonly kind: 'erase' };

export interface FactoryStack {
  readonly item: string;
  readonly count: number;
}

/** The selected building as the inspector shows it, sampled a few times a second. */
export interface FactoryInspection {
  readonly handle: BuildingHandle;
  readonly building: string;
  /** Absent for a building that only has components (a power pole) */
  readonly role?: BuildingRole['kind'];
  readonly status: 'idle' | 'working' | 'blocked' | 'unpowered';
  readonly recipe?: string;
  /** Of the running recipe or mining period, 0..1 */
  readonly progress: number;
  readonly recipes: readonly string[];
  readonly pinned?: string;
  /** A miner's: what it can mine, and what it mines */
  readonly yields: readonly string[];
  readonly mined?: string;
  /** A depot door's: the item each output port gives */
  readonly outputs: readonly (string | null)[];
  readonly contents: readonly FactoryStack[];
  /** The power grid the building is part of: what it gives and what its working members draw */
  readonly grid?: { readonly supply: number; readonly demand: number };
  /** A generator's burning fuel */
  readonly fuel?: string;
  /** The transfer component's clock toward its next send into the depot, 0..1 */
  readonly transfer?: number;
}

const STATUS_NAMES = {
  [STATUS_WORKING]: 'working',
  [STATUS_BLOCKED]: 'blocked',
  [STATUS_UNPOWERED]: 'unpowered',
} as const satisfies Record<number, FactoryInspection['status']>;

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
  /** What the depot holds, most first */
  readonly depot: readonly FactoryStack[];
  readonly paused: boolean;
  readonly tick: number;
  /** The buildings on the digit keys 1–9; kept across visits */
  readonly hotbar: readonly (string | null)[];
  /** The building menu, open; picking in it fills `slot` when there is one */
  readonly menu?: { readonly slot?: number };
  readonly speed: FactorySpeed;
}

export const HOTBAR_SLOTS = 9;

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
        depot: [],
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
  /** The camera the pointer drives; set while the stage's input is installed */
  camera?: FactoryCameraViews;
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
    // A slot naming a building this factory does not have is empty
    const hotbar = this.store
      .getState()
      .hotbar.map((id) => (id && factory.factory.rules.buildings.has(id) ? id : null));
    this.store.setState({ ready: true, hotbar, speed: factory.factory.speed });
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

  rotate(): void {
    if (!this.store.getState().editing) return;
    this.store.setState({ rotation: turn(this.store.getState().rotation, 1) });
    this.updatePreview();
  }

  /** Esc: close the menu, drop the belt being laid, or with neither, put the tool down. */
  cancel(): void {
    if (this.store.getState().menu) {
      this.closeMenu();
    } else if (this.beltStart) {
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

  /** The selected miner mines `item`. */
  setMinedItem(item: string): void {
    const { selected, editing } = this.store.getState();
    if (!this.factory || selected === undefined || !editing) return;
    this.factory.factory.layout.setMinedItem(selected, item);
    this.inspect();
  }

  /** The selected depot door's output `port` gives `item`, or nothing. */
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
  // z) to `end`, joining at its ends the belts and ports it meets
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
    if (cell && tool.kind === 'build') {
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

  private inspect(): void {
    const component = this.factory;
    if (!component) return;
    const { factory } = component;
    const tick = factory.state.tick;
    const depot = [...factory.depotContents()]
      .map(([item, count]) => ({ item, count }))
      .sort((a, b) => b.count - a.count || a.item.localeCompare(b.item));
    const { selected } = this.store.getState();
    const building = selected === undefined ? undefined : factory.layout.buildings.get(selected);
    if (!building) {
      this.store.setState({ tick, depot, inspection: undefined, selected: undefined });
      return;
    }
    const index = factory.buildingIndex(building.handle);
    // Placed and not compiled yet: the GPU has not taken the edit
    if (index < 0) return;
    const { graph, state } = factory;
    const role = building.def.role;
    const recipeIndex = state.activeRecipe[index];
    const recipe = recipeIndex >= 0 ? graph.recipes[recipeIndex] : undefined;
    const fuelIndex = state.fuel[index];
    const duration =
      role?.kind === 'miner'
        ? graph.minerPeriod[index]
        : role?.kind === 'generator'
          ? fuelIndex >= 0
            ? graph.fuelMs[fuelIndex]
            : 0
          : recipe
            ? graph.recipeDuration[recipeIndex]
            : 0;
    const pinnedIndex = state.pinnedRecipe[index];
    const grid = graph.gridOf[index];
    this.store.setState({
      tick,
      depot,
      inspection: {
        handle: building.handle,
        building: building.def.id,
        role: role?.kind,
        status: STATUS_NAMES[state.status[index] as keyof typeof STATUS_NAMES] ?? 'idle',
        recipe,
        progress: duration > 0 ? Math.min(1, state.progress[index] / duration) : 0,
        recipes: role?.kind === 'crafter' ? role.recipes : [],
        pinned: pinnedIndex >= 0 ? graph.recipes[pinnedIndex] : undefined,
        yields: role?.kind === 'miner' ? role.yields.map((y) => y.item) : [],
        mined: role?.kind === 'miner' ? factory.layout.minedYield(building).item : undefined,
        outputs:
          role?.kind === 'depot'
            ? building.def.outputs.map((_, port) => factory.layout.outputItem(building, port))
            : [],
        contents: [...factory.contents(building.handle)].map(([item, count]) => ({ item, count })),
        grid:
          grid >= 0
            ? { supply: state.gridSupply[grid], demand: state.gridDemand[grid] }
            : undefined,
        transfer:
          graph.transferMs[index] > 0
            ? state.transferTimer[index] / graph.transferMs[index]
            : undefined,
        fuel:
          fuelIndex >= 0
            ? graph.items[
                state.slotItem[graph.slotStart[index] + fuelIndex - graph.fuelStart[index]]
              ]
            : undefined,
      },
    });
  }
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
