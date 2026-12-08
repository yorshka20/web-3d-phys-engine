import { CELL, type FactoryGraph } from './graph';
import { type Dir, DIR_X, DIR_Z } from './grid';
import type { FactoryState } from './state';

/**
 * Places every belt item: `visit(x, z, dirX, dirZ, item)` with the position in cell units (cell
 * centres at integers) and the direction of travel. An item crosses a cell from the middle of its
 * entry edge to the cell centre, then to the middle of the exit edge, so it turns on corners.
 */
export function forEachBeltItem(
  g: FactoryGraph,
  s: FactoryState,
  visit: (x: number, z: number, dirX: number, dirZ: number, item: number) => void,
): void {
  for (let l = 0; l < g.lineCount; l++) {
    if (g.linePipe[l]) continue;
    const cells = g.lineCellCount[l];
    const head = g.lineCellStart[l] + cells - 1;
    for (let i = 0; i < s.lineItems[l]; i++) {
      const slot = g.lineItemStart[l] + ((s.lineHead[l] + i) % g.lineCapacity[l]);
      const pos = s.itemPos[slot];
      const k = Math.min(Math.floor(pos / CELL), cells - 1);
      const cell = head - k;
      const fromExit = (pos - k * CELL) / CELL;
      const cx = g.cellXZ[cell * 2];
      const cz = g.cellXZ[cell * 2 + 1];
      const dir = fromExit < 0.5 ? g.cellOutDir[cell] : g.cellInDir[cell];
      const sign = fromExit < 0.5 ? 0.5 - fromExit : -(fromExit - 0.5);
      visit(cx + DIR_X[dir] * sign, cz + DIR_Z[dir] * sign, DIR_X[dir], DIR_Z[dir], s.itemId[slot]);
    }
  }
}

/**
 * Every pipe cell holding a unit of fluid: `visit(x, z, inDir, outDir, item)`, once per unit (a
 * cell holds at most one).
 */
export function forEachFluidCell(
  g: FactoryGraph,
  s: FactoryState,
  visit: (x: number, z: number, inDir: Dir, outDir: Dir, item: number) => void,
): void {
  for (let l = 0; l < g.lineCount; l++) {
    if (!g.linePipe[l]) continue;
    const cells = g.lineCellCount[l];
    const head = g.lineCellStart[l] + cells - 1;
    for (let i = 0; i < s.lineItems[l]; i++) {
      const slot = g.lineItemStart[l] + ((s.lineHead[l] + i) % g.lineCapacity[l]);
      const cell = head - Math.min(Math.floor(s.itemPos[slot] / CELL), cells - 1);
      visit(
        g.cellXZ[cell * 2],
        g.cellXZ[cell * 2 + 1],
        g.cellInDir[cell] as Dir,
        g.cellOutDir[cell] as Dir,
        s.itemId[slot],
      );
    }
  }
}
