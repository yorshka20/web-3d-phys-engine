import {
  type Cell,
  cellKey,
  DIR_X,
  DIR_Z,
  type Dir,
  dirBetween,
  opposite,
  footprintSize,
  type Rotation,
  rotateFootprintCell,
  turn,
} from './grid';
import type { BuildingDef, FactoryRules, ItemId, MinerYield, PortDef } from './rules';

export type BuildingHandle = number;

export interface PlacedBuilding {
  readonly handle: BuildingHandle;
  readonly def: BuildingDef;
  /** Min corner of the rotated footprint. */
  readonly x: number;
  readonly z: number;
  readonly rot: Rotation;
  readonly width: number;
  readonly depth: number;
}

/** Where a building stands, placed or about to be. */
export type BuildingPlacement = Omit<PlacedBuilding, 'handle'>;

/** What a run of cells carries: solid items on belts, fluids in pipes. */
export type Layer = 'belt' | 'pipe';

/**
 * A belt or pipe cell: items enter moving `inDir` and leave moving `outDir` (they differ on a
 * corner).
 */
export interface PlacedBelt {
  readonly x: number;
  readonly z: number;
  readonly inDir: Dir;
  readonly outDir: Dir;
  readonly layer: Layer;
}

/** A building port placed in the world: `x`, `z` is the footprint cell the port sits on. */
export interface PlacedPort<B extends BuildingPlacement = PlacedBuilding> {
  readonly building: B;
  readonly index: number;
  readonly x: number;
  readonly z: number;
  readonly dir: Dir;
  readonly layer: Layer;
}

/** How items enter the first cell and leave the last cell of a belt path. */
export interface BeltEnds {
  readonly start?: Dir;
  readonly end?: Dir;
}

export type PlaceCheck =
  | { readonly ok: true }
  | {
      readonly ok: false;
      readonly reason: 'unknownBuilding' | 'occupied';
    };

type Occupant =
  | { readonly kind: 'building'; readonly handle: BuildingHandle }
  | { readonly kind: Layer };

/**
 * What stands where, and what the player set on it: buildings with the item a miner mines and the
 * item each output port gives, belts and pipes (a cell holds one of the three). Structure only; the running state lives in `FactoryState`, built
 * from a compiled graph of this layout.
 */
export class FactoryLayout {
  readonly buildings = new Map<BuildingHandle, PlacedBuilding>();
  readonly belts = new Map<number, PlacedBelt>();
  readonly pipes = new Map<number, PlacedBelt>();
  private readonly occupancy = new Map<number, Occupant>();
  /** Per building: the item each output port gives (`outputItem`). */
  private readonly itemChoices = new Map<BuildingHandle, (ItemId | null)[]>();
  /** Per miner: the item it mines, when chosen. */
  private readonly mined = new Map<BuildingHandle, ItemId>();
  private nextHandle = 1;
  /** Bumps on every structural change. */
  version = 0;

  constructor(readonly rules: FactoryRules) {}

  occupantAt(cell: Cell): PlacedBuilding | PlacedBelt | undefined {
    const key = cellKey(cell.x, cell.z);
    const occupant = this.occupancy.get(key);
    if (!occupant) return undefined;
    return occupant.kind === 'building'
      ? this.buildings.get(occupant.handle)
      : this.cells(occupant.kind).get(key);
  }

  /** The belt or pipe cells. */
  cells(layer: Layer): Map<number, PlacedBelt> {
    return layer === 'belt' ? this.belts : this.pipes;
  }

  canPlace(buildingId: string, origin: Cell, rot: Rotation): PlaceCheck {
    const def = this.rules.buildings.get(buildingId);
    if (!def) return { ok: false, reason: 'unknownBuilding' };
    const [width, depth] = footprintSize(def.footprint[0], def.footprint[1], rot);
    for (let dz = 0; dz < depth; dz++) {
      for (let dx = 0; dx < width; dx++) {
        if (this.occupancy.has(cellKey(origin.x + dx, origin.z + dz))) {
          return { ok: false, reason: 'occupied' };
        }
      }
    }
    return { ok: true };
  }

  place(buildingId: string, origin: Cell, rot: Rotation): BuildingHandle {
    const check = this.canPlace(buildingId, origin, rot);
    if (!check.ok)
      throw new Error(`Cannot place ${buildingId} at ${origin.x},${origin.z}: ${check.reason}`);
    const def = this.rules.buildings.get(buildingId)!;
    const [width, depth] = footprintSize(def.footprint[0], def.footprint[1], rot);
    const handle = this.nextHandle++;
    this.buildings.set(handle, { handle, def, x: origin.x, z: origin.z, rot, width, depth });
    for (let dz = 0; dz < depth; dz++) {
      for (let dx = 0; dx < width; dx++) {
        this.occupancy.set(cellKey(origin.x + dx, origin.z + dz), { kind: 'building', handle });
      }
    }
    this.version++;
    return handle;
  }

  /**
   * The belts (or pipes) a run of orthogonally adjacent cells becomes; the items move from the
   * first cell to the last. `ends.start` is the way items enter the first cell and `ends.end`
   * the way they leave the last (default: straight on), so a run can start or end on a corner.
   * Undefined when the cells are not a run.
   */
  planBelt(
    path: readonly Cell[],
    ends: BeltEnds = {},
    layer: Layer = 'belt',
  ): PlacedBelt[] | undefined {
    if (path.length === 0) return undefined;
    const dirs: Dir[] = [];
    for (let i = 1; i < path.length; i++) {
      const dir = dirBetween(path[i - 1], path[i]);
      if (dir === undefined) return undefined;
      dirs.push(dir);
    }
    // A cell never sends items back the way they came: an end that would turn it around is
    // dropped, and the cell runs straight
    const first = dirs[0];
    const start =
      ends.start !== undefined && first !== undefined && ends.start === opposite(first)
        ? undefined
        : ends.start;
    const lastStep = dirs[dirs.length - 1];
    const into = lastStep ?? start;
    const end =
      ends.end !== undefined && into !== undefined && ends.end === opposite(into)
        ? undefined
        : ends.end;
    const last = lastStep ?? end ?? start ?? 0;
    return path.map((cell, i) => ({
      x: cell.x,
      z: cell.z,
      inDir: i > 0 ? dirs[i - 1] : (start ?? first ?? last),
      outDir: i < dirs.length ? dirs[i] : (end ?? last),
      layer,
    }));
  }

  /**
   * Lays the belts (or pipes) `planBelt` plans. Cells already holding the same layer are
   * replaced; a building or the other layer anywhere on the path rejects the whole path.
   */
  placeBelt(path: readonly Cell[], ends: BeltEnds = {}, layer: Layer = 'belt'): boolean {
    const belts = this.planBelt(path, ends, layer);
    if (!belts) return false;
    for (const cell of path) {
      const kind = this.occupancy.get(cellKey(cell.x, cell.z))?.kind;
      if (kind !== undefined && kind !== layer) return false;
    }
    const cells = this.cells(layer);
    for (const belt of belts) {
      const key = cellKey(belt.x, belt.z);
      cells.set(key, belt);
      this.occupancy.set(key, { kind: layer });
    }
    this.version++;
    return true;
  }

  /** Removes everything; handles are not reused. */
  clear(): void {
    this.buildings.clear();
    this.belts.clear();
    this.pipes.clear();
    this.occupancy.clear();
    this.itemChoices.clear();
    this.mined.clear();
    this.version++;
  }

  /** Removes whatever occupies `cell`. */
  remove(cell: Cell): boolean {
    const key = cellKey(cell.x, cell.z);
    const occupant = this.occupancy.get(key);
    if (!occupant) return false;
    if (occupant.kind !== 'building') {
      this.cells(occupant.kind).delete(key);
      this.occupancy.delete(key);
    } else {
      const building = this.buildings.get(occupant.handle)!;
      for (let dz = 0; dz < building.depth; dz++) {
        for (let dx = 0; dx < building.width; dx++) {
          this.occupancy.delete(cellKey(building.x + dx, building.z + dz));
        }
      }
      this.buildings.delete(occupant.handle);
      this.itemChoices.delete(occupant.handle);
      this.mined.delete(occupant.handle);
    }
    this.version++;
    return true;
  }

  inputPorts<B extends BuildingPlacement>(building: B): PlacedPort<B>[] {
    return building.def.inputs.map((port, index) => this.placePort(building, port, index));
  }

  outputPorts<B extends BuildingPlacement>(building: B): PlacedPort<B>[] {
    return building.def.outputs.map((port, index) => this.placePort(building, port, index));
  }

  /**
   * The way items enter a belt (or pipe) laid on `cell`: one already there keeps its own, else
   * the tail of a neighbouring one or a building output port of the layer that points into the
   * cell. Starting a run on another's end so extends it.
   */
  entryInto(cell: Cell, layer: Layer = 'belt'): Dir | undefined {
    const cells = this.cells(layer);
    const here = cells.get(cellKey(cell.x, cell.z));
    if (here) return here.inDir;
    for (const side of [0, 1, 2, 3] as const) {
      const belt = cells.get(cellKey(cell.x - DIR_X[side], cell.z - DIR_Z[side]));
      if (belt?.outDir === side) return side;
    }
    return this.portBeside(cell, layer, (building) => this.outputPorts(building), 1);
  }

  /**
   * The way items leave a belt (or pipe) laid on `cell`: one already there keeps its own, else
   * the head of a neighbouring one or a building input port of the layer that takes from the
   * cell.
   */
  exitFrom(cell: Cell, layer: Layer = 'belt'): Dir | undefined {
    const cells = this.cells(layer);
    const here = cells.get(cellKey(cell.x, cell.z));
    if (here) return here.outDir;
    for (const side of [0, 1, 2, 3] as const) {
      const belt = cells.get(cellKey(cell.x + DIR_X[side], cell.z + DIR_Z[side]));
      if (belt?.inDir === side) return side;
    }
    return this.portBeside(cell, layer, (building) => this.inputPorts(building), -1);
  }

  // A port of `layer` on a neighbouring building whose cell stepped `sign` × its direction is `cell`
  private portBeside(
    cell: Cell,
    layer: Layer,
    ports: (building: PlacedBuilding) => PlacedPort[],
    sign: 1 | -1,
  ): Dir | undefined {
    for (const side of [0, 1, 2, 3] as const) {
      const occupant = this.occupancy.get(cellKey(cell.x + DIR_X[side], cell.z + DIR_Z[side]));
      if (occupant?.kind !== 'building') continue;
      const port = ports(this.buildings.get(occupant.handle)!).find(
        (p) =>
          p.layer === layer &&
          p.x + sign * DIR_X[p.dir] === cell.x &&
          p.z + sign * DIR_Z[p.dir] === cell.z,
      );
      if (port) return port.dir;
    }
    return undefined;
  }

  /** The yield a miner mines: the chosen one, else its first. */
  minedYield(building: PlacedBuilding): MinerYield {
    const role = building.def.role;
    if (role?.kind !== 'miner') throw new Error(`${building.def.id} is not a miner`);
    const chosen = this.mined.get(building.handle);
    return role.yields.find((y) => y.item === chosen) ?? role.yields[0];
  }

  setMinedItem(handle: BuildingHandle, item: ItemId): void {
    const building = this.buildings.get(handle);
    const role = building?.def.role;
    if (role?.kind !== 'miner' || !role.yields.some((y) => y.item === item))
      throw new Error(`Building ${handle} cannot mine ${item}`);
    if (this.mined.get(handle) === item) return;
    this.mined.set(handle, item);
    this.version++;
  }

  /**
   * The item an output port gives: for a depot door, null for none; for any other building, the
   * one item the port sends, null for whatever its layer carries.
   */
  outputItem(building: PlacedBuilding, port: number): ItemId | null {
    return this.itemChoices.get(building.handle)?.[port] ?? null;
  }

  /** Whether output `port` of a building may be set to give `item`: one its layer carries. */
  canOutput(building: PlacedBuilding, port: number, item: ItemId): boolean {
    const def = this.rules.items.get(item);
    const portDef = building.def.outputs[port];
    return !!def && !!portDef && def.solid === !portDef.pipe;
  }

  /** Sets the item an output port gives (`outputItem`). */
  setOutputItem(handle: BuildingHandle, port: number, item: ItemId | null): void {
    const building = this.buildings.get(handle);
    if (!building || port < 0 || port >= building.def.outputs.length)
      throw new Error(`Building ${handle} has no output ${port}`);
    if (item !== null && !this.canOutput(building, port, item))
      throw new Error(`Output ${port} of building ${handle} does not carry ${item}`);
    this.setChoice(handle, port, item);
  }

  private setChoice(handle: BuildingHandle, index: number, item: ItemId | null): void {
    const choices = this.itemChoices.get(handle) ?? [];
    if (choices[index] === item) return;
    choices[index] = item;
    this.itemChoices.set(handle, choices);
    this.version++;
  }

  private placePort<B extends BuildingPlacement>(
    building: B,
    port: PortDef,
    index: number,
  ): PlacedPort<B> {
    const [x, z] = rotateFootprintCell(
      port.cell[0],
      port.cell[1],
      building.def.footprint[0],
      building.def.footprint[1],
      building.rot,
    );
    return {
      building,
      index,
      x: building.x + x,
      z: building.z + z,
      dir: turn(port.dir, building.rot),
      layer: port.pipe ? 'pipe' : 'belt',
    };
  }
}
