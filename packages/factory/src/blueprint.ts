import { type Cell, cellKey, footprintSize, type Rotation, turn } from './grid';
import type {
  BuildingHandle,
  BuildingPlacement,
  FactoryLayout,
  PlacedBelt,
  PlacedBuilding,
} from './layout';
import type { FactoryRules, ItemId } from './rules';
import type { FactoryWorld } from './world';

/** A copied building: its footprint's min corner relative to the blueprint's anchor, and its settings. */
export interface BlueprintBuilding {
  readonly building: string;
  readonly x: number;
  readonly z: number;
  readonly rot: Rotation;
  /** A miner's mined item */
  readonly mined?: ItemId;
  /** A depot door's item per output port */
  readonly outputs: readonly (ItemId | null)[];
  /** A crafter's pinned recipe */
  readonly recipe?: string;
}

/** Buildings and belts copied out of a layout, around an anchor at 0, 0 (the pointer when pasted). */
export interface FactoryBlueprint {
  /** Where the anchor stood in the layout it was copied from */
  readonly anchor: Cell;
  readonly buildings: readonly BlueprintBuilding[];
  readonly belts: readonly PlacedBelt[];
}

/** A blueprint put down: the placements, each building with what to set on it once placed. */
export interface PlacedBlueprint {
  readonly buildings: readonly (BuildingPlacement & { readonly source: BlueprintBuilding })[];
  readonly belts: readonly PlacedBelt[];
}

/** Copies `buildings` and `belts` of `factory`, anchored at the middle of the cells they cover. */
export function captureBlueprint(
  factory: FactoryWorld,
  buildings: readonly PlacedBuilding[],
  belts: readonly PlacedBelt[],
): FactoryBlueprint {
  let minX = Infinity;
  let minZ = Infinity;
  let maxX = -Infinity;
  let maxZ = -Infinity;
  const cover = (x0: number, z0: number, x1: number, z1: number) => {
    minX = Math.min(minX, x0);
    minZ = Math.min(minZ, z0);
    maxX = Math.max(maxX, x1);
    maxZ = Math.max(maxZ, z1);
  };
  for (const b of buildings) cover(b.x, b.z, b.x + b.width - 1, b.z + b.depth - 1);
  for (const b of belts) cover(b.x, b.z, b.x, b.z);
  const ax = Math.floor((minX + maxX) / 2);
  const az = Math.floor((minZ + maxZ) / 2);

  const { layout, state, graph } = factory;
  return {
    anchor: { x: ax, z: az },
    buildings: buildings.map((b) => {
      const role = b.def.role;
      const index = factory.buildingIndex(b.handle);
      const pinned = index >= 0 ? state.pinnedRecipe[index] : -1;
      return {
        building: b.def.id,
        x: b.x - ax,
        z: b.z - az,
        rot: b.rot,
        mined: role?.kind === 'miner' ? layout.minedYield(b).item : undefined,
        outputs: b.def.outputs.map((_, p) => layout.outputItem(b, p)),
        recipe: pinned >= 0 ? graph.recipes[pinned] : undefined,
      };
    }),
    belts: belts.map((b) => ({ ...b, x: b.x - ax, z: b.z - az })),
  };
}

/**
 * The blueprint after `quarterTurns` turns about its anchor, the way `turn` turns a direction:
 * a cell (x, z) goes to (z, −x) per turn.
 */
export function turnBlueprint(
  blueprint: FactoryBlueprint,
  rules: FactoryRules,
  quarterTurns: number,
): FactoryBlueprint {
  const turns = quarterTurns & 3;
  if (turns === 0) return blueprint;
  const turnCell = (x: number, z: number): [number, number] => {
    for (let i = 0; i < turns; i++) [x, z] = [z, -x];
    return [x, z];
  };
  return {
    ...blueprint,
    buildings: blueprint.buildings.map((b) => {
      const def = rules.buildings.get(b.building)!;
      const [width, depth] = footprintSize(def.footprint[0], def.footprint[1], b.rot);
      const rot = turn(b.rot, turns);
      const [turnedWidth, turnedDepth] = footprintSize(def.footprint[0], def.footprint[1], rot);
      // Twice the footprint centre, so it stays integral on even footprints
      const [cx, cz] = turnCell(2 * b.x + width - 1, 2 * b.z + depth - 1);
      return { ...b, rot, x: (cx - turnedWidth + 1) / 2, z: (cz - turnedDepth + 1) / 2 };
    }),
    belts: blueprint.belts.map((b) => {
      const [x, z] = turnCell(b.x, b.z);
      return { ...b, x, z, inDir: turn(b.inDir, turns), outDir: turn(b.outDir, turns) };
    }),
  };
}

/** The blueprint with its anchor on `at`. */
export function placeBlueprint(
  blueprint: FactoryBlueprint,
  rules: FactoryRules,
  at: Cell,
): PlacedBlueprint {
  return {
    buildings: blueprint.buildings.map((source) => {
      const def = rules.buildings.get(source.building)!;
      const [width, depth] = footprintSize(def.footprint[0], def.footprint[1], source.rot);
      return { def, x: at.x + source.x, z: at.z + source.z, rot: source.rot, width, depth, source };
    }),
    belts: blueprint.belts.map((b) => ({ ...b, x: at.x + b.x, z: at.z + b.z })),
  };
}

/**
 * Whether a blueprint goes down whole: every cell it covers is free, or holds something
 * `replaceable` (what is being moved, and goes away before the blueprint is built).
 */
export function blueprintFits(
  layout: FactoryLayout,
  placed: PlacedBlueprint,
  replaceable?: (occupant: PlacedBuilding | PlacedBelt) => boolean,
): boolean {
  const taken = (x: number, z: number) => {
    const occupant = layout.occupantAt({ x, z });
    return occupant !== undefined && !replaceable?.(occupant);
  };
  return !(
    placed.buildings.some((b) => {
      for (let dz = 0; dz < b.depth; dz++) {
        for (let dx = 0; dx < b.width; dx++) if (taken(b.x + dx, b.z + dz)) return true;
      }
      return false;
    }) || placed.belts.some((b) => taken(b.x, b.z))
  );
}

/**
 * Builds a placed blueprint into `factory`, each building with its copied settings; returns the
 * new buildings and the belt cells, by `cellKey`.
 */
export function buildBlueprint(
  factory: FactoryWorld,
  placed: PlacedBlueprint,
): { readonly buildings: BuildingHandle[]; readonly belts: number[] } {
  const { layout } = factory;
  const buildings: BuildingHandle[] = [];
  for (const { def, x, z, rot, source } of placed.buildings) {
    const handle = layout.place(def.id, { x, z }, rot);
    buildings.push(handle);
    if (source.mined) layout.setMinedItem(handle, source.mined);
    source.outputs.forEach((item, port) => item && layout.setOutputItem(handle, port, item));
    if (source.recipe) factory.setRecipe(handle, source.recipe);
  }
  for (const belt of placed.belts) {
    layout.placeBelt([belt], { start: belt.inDir, end: belt.outDir }, belt.layer);
  }
  return { buildings, belts: placed.belts.map((b) => cellKey(b.x, b.z)) };
}
