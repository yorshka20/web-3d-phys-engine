import {
  type Cell,
  DIR_X,
  DIR_Z,
  type Dir,
  footprintSize,
  opposite,
  type Rotation,
  step,
} from './grid';
import type {
  BeltEnds,
  BuildingPlacement,
  FactoryLayout,
  Layer,
  PlacedBelt,
  PlacedPort,
} from './layout';
import type { BuildingDef } from './rules';

/** Where a building's min corner goes for its rotated footprint to be centred on `cell`. */
export function centredOrigin(def: BuildingDef, cell: Cell, rot: Rotation): Cell {
  const [width, depth] = footprintSize(def.footprint[0], def.footprint[1], rot);
  return { x: cell.x - Math.floor((width - 1) / 2), z: cell.z - Math.floor((depth - 1) / 2) };
}

/**
 * A cell outside each port of `building`, flowing the way the port takes or gives items: which
 * side goes in and which comes out.
 */
export function portCells(layout: FactoryLayout, building: BuildingPlacement): PlacedBelt[] {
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

/**
 * A belt (or pipe) run from `start` to `end`: an L along x, then z, joining at its ends the
 * belts (pipes) and ports of its layer it meets. Items run from `start` to `end`, so a run laid
 * the wrong way joins nothing. A single cell off any port faces `facing`.
 */
export function beltRun(
  layout: FactoryLayout,
  start: Cell,
  end: Cell,
  layer: Layer,
  facing?: Dir,
): { path: Cell[]; ends: BeltEnds } {
  const path: Cell[] = [start];
  let { x, z } = start;
  while (x !== end.x) path.push({ x: (x += Math.sign(end.x - x)), z });
  while (z !== end.z) path.push({ x, z: (z += Math.sign(end.z - z)) });
  return {
    path,
    ends: {
      start: layout.entryInto(start, layer) ?? (path.length === 1 ? facing : undefined),
      end: layout.exitFrom(end, layer),
    },
  };
}

/**
 * The shortest path over free cells from `start` to `end`, within `margin` cells of the box the
 * two span; undefined when there is none.
 */
export function freePath(
  layout: FactoryLayout,
  start: Cell,
  end: Cell,
  margin = 8,
): Cell[] | undefined {
  const minX = Math.min(start.x, end.x) - margin;
  const maxX = Math.max(start.x, end.x) + margin;
  const minZ = Math.min(start.z, end.z) - margin;
  const maxZ = Math.max(start.z, end.z) + margin;
  const inside = (c: Cell) => c.x >= minX && c.x <= maxX && c.z >= minZ && c.z <= maxZ;
  const key = (c: Cell) => `${c.x},${c.z}`;
  const previous = new Map<string, Cell | null>([[key(start), null]]);
  const queue: Cell[] = [start];
  for (let head = 0; head < queue.length; head++) {
    const cell = queue[head];
    if (cell.x === end.x && cell.z === end.z) {
      const path: Cell[] = [];
      for (let c: Cell | null = cell; c; c = previous.get(key(c))!) path.unshift(c);
      return path;
    }
    for (const dir of [0, 1, 2, 3] as const) {
      const next = step(cell, dir);
      if (previous.has(key(next)) || !inside(next) || layout.occupantAt(next)) continue;
      previous.set(key(next), cell);
      queue.push(next);
    }
  }
  return undefined;
}

/**
 * Lays a belt from what output port `from` sends into to what input port `to` takes from, along
 * the shortest free path; false when there is none.
 */
export function connectPorts(layout: FactoryLayout, from: PlacedPort, to: PlacedPort): boolean {
  const path = freePath(layout, step(from, from.dir), step(to, opposite(to.dir)));
  return !!path && layout.placeBelt(path, { start: from.dir, end: to.dir }, from.layer);
}
