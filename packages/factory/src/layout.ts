import {
  type Cell,
  cellKey,
  type Dir,
  dirBetween,
  footprintSize,
  type Rotation,
  rotateFootprintCell,
  turn,
} from './grid';
import type { BuildingDef, FactoryRules, ItemId } from './rules';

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

/** A belt cell: items enter moving `inDir` and leave moving `outDir` (they differ on a corner). */
export interface PlacedBelt {
  readonly x: number;
  readonly z: number;
  readonly inDir: Dir;
  readonly outDir: Dir;
}

/** A building port placed in the world: `x`, `z` is the footprint cell the port sits on. */
export interface PlacedPort {
  readonly building: PlacedBuilding;
  readonly index: number;
  readonly x: number;
  readonly z: number;
  readonly dir: Dir;
}

export type PlaceCheck =
  | { readonly ok: true }
  | {
      readonly ok: false;
      readonly reason: 'unknownBuilding' | 'occupied' | 'noResource';
    };

type Occupant =
  | { readonly kind: 'building'; readonly handle: BuildingHandle }
  | { readonly kind: 'belt' };

/**
 * What stands where: buildings, belts and resource nodes. Structure only; the running state
 * lives in `FactoryState`, built from a compiled graph of this layout.
 */
export class FactoryLayout {
  readonly buildings = new Map<BuildingHandle, PlacedBuilding>();
  readonly belts = new Map<number, PlacedBelt>();
  readonly resources = new Map<number, ItemId>();
  private readonly occupancy = new Map<number, Occupant>();
  private nextHandle = 1;
  /** Bumps on every structural change. */
  version = 0;

  constructor(readonly rules: FactoryRules) {}

  addResourceNode(cell: Cell, item: ItemId): void {
    this.resources.set(cellKey(cell.x, cell.z), item);
    this.version++;
  }

  occupantAt(cell: Cell): PlacedBuilding | PlacedBelt | undefined {
    const key = cellKey(cell.x, cell.z);
    const occupant = this.occupancy.get(key);
    if (!occupant) return undefined;
    return occupant.kind === 'belt' ? this.belts.get(key) : this.buildings.get(occupant.handle);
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
    if (def.role.kind === 'miner' && this.minedItem(def, origin, rot) === undefined) {
      return { ok: false, reason: 'noResource' };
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
   * Lays belts along `path`, a run of orthogonally adjacent cells; the items move from the first
   * cell to the last. `endDir` turns the last cell (default: straight on). Cells already holding a
   * belt are replaced; a building anywhere on the path rejects the whole path.
   */
  placeBelt(path: readonly Cell[], endDir?: Dir): boolean {
    if (path.length === 0) return false;
    const dirs: Dir[] = [];
    for (let i = 1; i < path.length; i++) {
      const dir = dirBetween(path[i - 1], path[i]);
      if (dir === undefined) return false;
      dirs.push(dir);
    }
    for (const cell of path) {
      if (this.occupancy.get(cellKey(cell.x, cell.z))?.kind === 'building') return false;
    }
    const last = dirs.length ? dirs[dirs.length - 1] : (endDir ?? 0);
    for (let i = 0; i < path.length; i++) {
      const inDir = i > 0 ? dirs[i - 1] : (dirs[0] ?? last);
      const outDir = i < dirs.length ? dirs[i] : (endDir ?? last);
      const key = cellKey(path[i].x, path[i].z);
      this.belts.set(key, { x: path[i].x, z: path[i].z, inDir, outDir });
      this.occupancy.set(key, { kind: 'belt' });
    }
    this.version++;
    return true;
  }

  /** Removes whatever occupies `cell`. */
  remove(cell: Cell): boolean {
    const key = cellKey(cell.x, cell.z);
    const occupant = this.occupancy.get(key);
    if (!occupant) return false;
    if (occupant.kind === 'belt') {
      this.belts.delete(key);
      this.occupancy.delete(key);
    } else {
      const building = this.buildings.get(occupant.handle)!;
      for (let dz = 0; dz < building.depth; dz++) {
        for (let dx = 0; dx < building.width; dx++) {
          this.occupancy.delete(cellKey(building.x + dx, building.z + dz));
        }
      }
      this.buildings.delete(occupant.handle);
    }
    this.version++;
    return true;
  }

  inputPorts(building: PlacedBuilding): PlacedPort[] {
    return building.def.inputs.map((port, index) =>
      this.placePort(building, port.cell, port.dir, index),
    );
  }

  outputPorts(building: PlacedBuilding): PlacedPort[] {
    return building.def.outputs.map((port, index) =>
      this.placePort(building, port.cell, port.dir, index),
    );
  }

  /** The item a miner placed so would mine, if its mine cell covers a node it can mine. */
  minedItem(def: BuildingDef, origin: Cell, rot: Rotation): ItemId | undefined {
    if (def.role.kind !== 'miner') return undefined;
    const [mx, mz] = rotateFootprintCell(
      def.role.mineCell[0],
      def.role.mineCell[1],
      def.footprint[0],
      def.footprint[1],
      rot,
    );
    const item = this.resources.get(cellKey(origin.x + mx, origin.z + mz));
    return def.role.yields.some((y) => y.item === item) ? item : undefined;
  }

  private placePort(
    building: PlacedBuilding,
    cell: readonly [number, number],
    dir: Dir,
    index: number,
  ): PlacedPort {
    const [x, z] = rotateFootprintCell(
      cell[0],
      cell[1],
      building.def.footprint[0],
      building.def.footprint[1],
      building.rot,
    );
    return { building, index, x: building.x + x, z: building.z + z, dir: turn(dir, building.rot) };
  }
}
