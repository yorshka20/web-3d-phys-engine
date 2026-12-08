/**
 * Grid conventions of the factory: integer cells on the ground plane, one cell per metre.
 * A direction is a quarter turn: 0 = +z, 1 = +x, 2 = -z, 3 = -x, so adding 1 turns +z toward
 * +x: a positive turn about +y, counterclockwise seen from above (the engine frame is
 * right-handed, y up). Heading +z, a turn to +x is a left turn.
 */
export type Dir = 0 | 1 | 2 | 3;
export type Rotation = Dir;

export const DIR_X: readonly number[] = [0, 1, 0, -1];
export const DIR_Z: readonly number[] = [1, 0, -1, 0];

export interface Cell {
  readonly x: number;
  readonly z: number;
}

export function turn(dir: Dir, quarterTurns: number): Dir {
  return ((dir + quarterTurns) & 3) as Dir;
}

export function opposite(dir: Dir): Dir {
  return turn(dir, 2);
}

/** A yaw in degrees (0 = +z, 90 = +x), snapped to a quarter turn. */
export function dirFromDegrees(degrees: number): Dir {
  return (Math.round(degrees / 90) & 3) as Dir;
}

/** The direction from `a` to the orthogonal neighbour `b`, or undefined when they are not neighbours. */
export function dirBetween(a: Cell, b: Cell): Dir | undefined {
  const dx = b.x - a.x;
  const dz = b.z - a.z;
  if (Math.abs(dx) + Math.abs(dz) !== 1) return undefined;
  if (dz === 1) return 0;
  if (dx === 1) return 1;
  if (dz === -1) return 2;
  return 3;
}

export function step(cell: Cell, dir: Dir): Cell {
  return { x: cell.x + DIR_X[dir], z: cell.z + DIR_Z[dir] };
}

const KEY_OFFSET = 1 << 15;

/** Cells as map keys; coordinates must stay within ±32767. */
export function cellKey(x: number, z: number): number {
  return (x + KEY_OFFSET) * 65536 + (z + KEY_OFFSET);
}

export function footprintSize(width: number, depth: number, rot: Rotation): [number, number] {
  return rot & 1 ? [depth, width] : [width, depth];
}

/**
 * A cell of an unrotated `width` x `depth` footprint, after `rot` quarter turns (as `turn`) of
 * the footprint about itself; the result is again relative to the rotated footprint's min corner.
 */
export function rotateFootprintCell(
  x: number,
  z: number,
  width: number,
  depth: number,
  rot: Rotation,
): [number, number] {
  let w = width;
  let d = depth;
  for (let i = 0; i < rot; i++) {
    const nx = z;
    const nz = w - 1 - x;
    x = nx;
    z = nz;
    [w, d] = [d, w];
  }
  return [x, z];
}
