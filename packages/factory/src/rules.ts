import type { Dir } from './grid';

export type ItemId = string;

/**
 * An item port of a building, in its unrotated footprint. `dir` is the way items flow through it.
 * A pipe port links only to pipes and carries fluids; any other port, only to belts and solids.
 */
export interface PortDef {
  readonly cell: readonly [x: number, z: number];
  readonly dir: Dir;
  readonly pipe?: boolean;
}

export interface ItemStack {
  readonly item: ItemId;
  readonly count: number;
}

/**
 * What a building does with items each tick: its state machine (idle / working / blocked /
 * unpowered) and the slots it holds. At most one per building; abilities any building may add
 * are the components beside it on `BuildingDef` (`transfer`, `power`, `pole`).
 */
export type BuildingRole =
  /** Turns inputs into outputs by one of `recipes` (ids, in preference order). */
  | { readonly kind: 'crafter'; readonly recipes: readonly string[] }
  /**
   * Produces one of `yields` (the player's choice, else the first) every `periodMs`, taking the
   * yield's `consume` from the depot first. Its output goes to its output ports.
   */
  | { readonly kind: 'miner'; readonly periodMs: number; readonly yields: readonly MinerYield[] }
  /**
   * Holds any items in `slots` stacks of at most `slotLimit` each (default: the item's stack
   * limit); takes from every input and gives to every output.
   */
  | { readonly kind: 'storage'; readonly slots: number; readonly slotLimit?: number }
  /**
   * A door of the depot, the factory's one shared inventory: its inputs put items in, each of its
   * outputs gives the item the player chose for it.
   */
  | { readonly kind: 'depot' }
  /** Burns the fuels its inputs bring, one at a time, while its grid draws power. */
  | { readonly kind: 'generator'; readonly fuels: readonly FuelDef[] };

/**
 * Sends what the building holds for output into the depot every `periodMs`, a whole stack at a
 * time until it holds nothing; its output ports keep giving in between.
 */
export interface TransferDef {
  readonly periodMs: number;
}

/**
 * Makes the building a power pole: it joins the poles within `reach` (cells between footprint
 * centres, the longer reach of the two) into one grid, and with `cover`, every building its
 * footprint grown by `cover` cells (x, z) touches.
 */
export interface PoleDef {
  readonly reach: number;
  readonly cover?: readonly [x: number, z: number];
}

export interface FuelDef {
  readonly item: ItemId;
  /** Power while one item burns, and for how long. */
  readonly power: number;
  readonly burnMs: number;
}

/**
 * A building's part in a power grid: `use` is drawn while a crafter or miner works (and it works
 * only inside a grid), `supply` is given all the time.
 */
export interface PowerDef {
  readonly use?: number;
  readonly supply?: number;
}

export interface MinerYield extends ItemStack {
  readonly consume?: ItemStack;
}

export interface BuildingDef {
  readonly id: string;
  readonly footprint: readonly [width: number, depth: number];
  readonly inputs: readonly PortDef[];
  readonly outputs: readonly PortDef[];
  readonly role?: BuildingRole;
  readonly transfer?: TransferDef;
  readonly power?: PowerDef;
  readonly pole?: PoleDef;
}

export interface RecipeDef {
  readonly id: string;
  readonly inputs: readonly ItemStack[];
  readonly outputs: readonly ItemStack[];
  readonly durationMs: number;
}

export interface ItemDef {
  readonly id: ItemId;
  /** Whether the item rides belts; a fluid flows through pipes. */
  readonly solid: boolean;
  /** The most of this item a building keeps in one buffer slot. */
  readonly stackLimit: number;
}

/** A belt or a pipe: one item (one unit of fluid) per cell. */
export interface BeltDef {
  /** Time an item takes to cross one cell. */
  readonly msPerCell: number;
}

/** Everything the simulation knows about a game's content. */
export interface FactoryRules {
  readonly buildings: ReadonlyMap<string, BuildingDef>;
  readonly recipes: ReadonlyMap<string, RecipeDef>;
  readonly items: ReadonlyMap<ItemId, ItemDef>;
  readonly belt: BeltDef;
  readonly pipe: BeltDef;
  /** The most of one item the depot holds. */
  readonly depotLimit: number;
}
