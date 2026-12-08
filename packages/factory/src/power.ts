import type { PlacedBuilding } from './layout';

/** The power grids of a layout, per building index; part of `FactoryGraph`. */
export interface PowerGrids {
  readonly gridCount: number;
  /** The grid a building is in, -1 for none. */
  readonly gridOf: Int32Array;
  /** Per grid, the buildings that give or draw power, in building order. */
  readonly gridMemberStart: Int32Array;
  readonly gridMemberCount: Int32Array;
  readonly gridMembers: Int32Array;
  /** Power a crafter or miner draws while it works; 0 for a building that needs none. */
  readonly powerUse: Int32Array;
  /** Power a building gives all the time. */
  readonly powerSupply: Int32Array;
}

/**
 * Poles within reach of each other form a grid; a building touched by a pole's cover joins the
 * pole's grid (and joins the grids of all poles covering it into one). Structure only, so it is
 * compiled with the layout: the tick only sums what the members give and draw.
 */
export function compilePowerGrids(buildings: readonly PlacedBuilding[]): PowerGrids {
  const n = buildings.length;
  const parent = Int32Array.from({ length: n }, (_, i) => i);
  const find = (i: number): number => {
    while (parent[i] !== i) i = parent[i] = parent[parent[i]];
    return i;
  };
  const union = (a: number, b: number) => {
    const ra = find(a);
    const rb = find(b);
    // The lower index is the root, so grid numbering follows building order
    if (ra !== rb) parent[Math.max(ra, rb)] = Math.min(ra, rb);
  };

  const poles: number[] = [];
  buildings.forEach((b, i) => {
    if (b.def.pole) poles.push(i);
  });
  const centre = (b: PlacedBuilding) => [b.x + b.width / 2, b.z + b.depth / 2];
  for (let a = 0; a < poles.length; a++) {
    for (let c = a + 1; c < poles.length; c++) {
      const pa = buildings[poles[a]];
      const pc = buildings[poles[c]];
      const reach = Math.max(reachOf(pa), reachOf(pc));
      const [ax, az] = centre(pa);
      const [cx, cz] = centre(pc);
      if ((ax - cx) ** 2 + (az - cz) ** 2 <= reach * reach) union(poles[a], poles[c]);
    }
  }

  const powerUse = new Int32Array(n);
  const powerSupply = new Int32Array(n);
  const inGrid = new Uint8Array(n);
  buildings.forEach((b, i) => {
    const kind = b.def.role?.kind;
    if (kind === 'crafter' || kind === 'miner') powerUse[i] = b.def.power?.use ?? 0;
    powerSupply[i] = b.def.power?.supply ?? 0;
  });
  for (const p of poles) {
    inGrid[p] = 1;
    const pole = buildings[p];
    const cover = pole.def.pole!.cover;
    if (!cover) continue;
    const x0 = pole.x - cover[0];
    const z0 = pole.z - cover[1];
    const x1 = pole.x + pole.width + cover[0];
    const z1 = pole.z + pole.depth + cover[1];
    buildings.forEach((b, i) => {
      if (i === p || !takesPart(b, powerUse[i], powerSupply[i])) return;
      if (b.x < x1 && b.x + b.width > x0 && b.z < z1 && b.z + b.depth > z0) {
        union(p, i);
        inGrid[i] = 1;
      }
    });
  }

  const gridOfRoot = new Map<number, number>();
  const gridOf = new Int32Array(n).fill(-1);
  const members: number[][] = [];
  for (let i = 0; i < n; i++) {
    if (!inGrid[i]) continue;
    const root = find(i);
    let grid = gridOfRoot.get(root);
    if (grid === undefined) {
      grid = members.length;
      gridOfRoot.set(root, grid);
      members.push([]);
    }
    gridOf[i] = grid;
    if (takesPart(buildings[i], powerUse[i], powerSupply[i])) members[grid].push(i);
  }
  const gridMemberStart = new Int32Array(members.length);
  const gridMemberCount = new Int32Array(members.length);
  let at = 0;
  members.forEach((list, g) => {
    gridMemberStart[g] = at;
    gridMemberCount[g] = list.length;
    at += list.length;
  });
  return {
    gridCount: members.length,
    gridOf,
    gridMemberStart,
    gridMemberCount,
    gridMembers: Int32Array.from(members.flat()),
    powerUse,
    powerSupply,
  };
}

function reachOf(b: PlacedBuilding): number {
  return b.def.pole?.reach ?? 0;
}

/** Whether a building gives or draws power, so a grid has a use for it. */
function takesPart(b: PlacedBuilding, use: number, supply: number): boolean {
  return use > 0 || supply > 0 || b.def.role?.kind === 'generator';
}
