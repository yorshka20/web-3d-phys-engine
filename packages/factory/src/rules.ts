import type { Dir } from './grid';

export type ItemId = string;

/** An item port of a building, in its unrotated footprint. `dir` is the way items flow through it. */
export interface PortDef {
  readonly cell: readonly [x: number, z: number];
  readonly dir: Dir;
}

export interface ItemStack {
  readonly item: ItemId;
  readonly count: number;
}

export type BuildingRole =
  /** Turns inputs into outputs by one of `recipes` (ids, in preference order). */
  | { readonly kind: 'crafter'; readonly recipes: readonly string[] }
  /**
   * Produces one of `yields` (the player's choice, else the first) every `periodMs`, taking the
   * yield's `consume` from the depot first. Its output goes to its output ports and, what they
   * leave, into the depot.
   */
  | { readonly kind: 'miner'; readonly periodMs: number; readonly yields: readonly MinerYield[] }
  /** Holds any items in `slots` stacks; takes from every input and gives to every output. */
  | { readonly kind: 'storage'; readonly slots: number }
  /**
   * A door of the depot, the factory's one shared inventory: its inputs put items in, each of its
   * outputs gives the item the player chose for it.
   */
  | { readonly kind: 'depot' };

export interface MinerYield extends ItemStack {
  readonly consume?: ItemStack;
}

export interface BuildingDef {
  readonly id: string;
  readonly footprint: readonly [width: number, depth: number];
  readonly inputs: readonly PortDef[];
  readonly outputs: readonly PortDef[];
  readonly role: BuildingRole;
}

export interface RecipeDef {
  readonly id: string;
  readonly inputs: readonly ItemStack[];
  readonly outputs: readonly ItemStack[];
  readonly durationMs: number;
}

export interface ItemDef {
  readonly id: ItemId;
  /** Whether the item rides belts (fluids live only in buildings and the depot). */
  readonly solid: boolean;
  /** The most of this item a building keeps in one buffer slot. */
  readonly stackLimit: number;
}

export interface BeltDef {
  /** Time an item takes to cross one cell. Belts carry one item per cell. */
  readonly msPerCell: number;
}

/** Everything the simulation knows about a game's content. */
export interface FactoryRules {
  readonly buildings: ReadonlyMap<string, BuildingDef>;
  readonly recipes: ReadonlyMap<string, RecipeDef>;
  readonly items: ReadonlyMap<ItemId, ItemDef>;
  readonly belt: BeltDef;
  /** The most of one item the depot holds. */
  readonly depotLimit: number;
}
