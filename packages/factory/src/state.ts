import type { FactoryGraph } from './graph';

export const STATUS_IDLE = 0;
export const STATUS_WORKING = 1;
export const STATUS_BLOCKED = 2;
/** A building that needs power and is in no grid. */
export const STATUS_UNPOWERED = 3;

/**
 * The running state of a compiled graph: flat integer arrays, laid out so the GPU tick can
 * take them as storage buffers unchanged.
 */
export class FactoryState {
  /** Belt item pool: distance to the line's head end (units) and item index, ring-buffered per line. */
  readonly itemPos: Int32Array;
  readonly itemId: Int32Array;
  readonly lineHead: Int32Array;
  readonly lineItems: Int32Array;

  readonly slotItem: Int32Array;
  readonly slotCount: Int32Array;
  /** The depot's count of each item. */
  readonly depot: Int32Array;

  /** Per building. */
  readonly activeRecipe: Int32Array;
  readonly progress: Int32Array;
  /** Recipe the player chose (index into `graph.recipes`), -1 to pick automatically. */
  readonly pinnedRecipe: Int32Array;
  /** The recipe started last, -1 before the first: what the building makes, between crafts too. */
  readonly lastRecipe: Int32Array;
  readonly status: Uint8Array;
  readonly cursor: Int32Array;
  /** A generator's burning fuel (index into the graph's fuel tables), -1 for none. */
  readonly fuel: Int32Array;
  /** The transfer component's clock: time since the last transfer, held at its period while sending. */
  readonly transferTimer: Int32Array;

  /** Per grid: what its members give and what its working members draw, summed each tick. */
  readonly gridSupply: Int32Array;
  readonly gridDemand: Int32Array;

  /**
   * Per link: the item offered this tick (-1 none), how many, the source slot they come from,
   * and how many the receiver took. Only links into the depot carry more than one.
   */
  readonly offer: Int32Array;
  readonly offerCount: Int32Array;
  readonly offerSlot: Int32Array;
  readonly accepted: Int32Array;

  tick = 0;

  constructor(graph: FactoryGraph) {
    const buildings = graph.buildings.length;
    this.itemPos = new Int32Array(graph.itemPoolSize);
    this.itemId = new Int32Array(graph.itemPoolSize);
    this.lineHead = new Int32Array(graph.lineCount);
    this.lineItems = new Int32Array(graph.lineCount);
    this.slotItem = graph.slotItemInit.slice();
    this.slotCount = new Int32Array(graph.slotTotal);
    this.depot = new Int32Array(graph.items.length);
    this.activeRecipe = new Int32Array(buildings).fill(-1);
    this.progress = new Int32Array(buildings);
    this.pinnedRecipe = new Int32Array(buildings).fill(-1);
    this.lastRecipe = new Int32Array(buildings).fill(-1);
    this.status = new Uint8Array(buildings);
    this.cursor = new Int32Array(buildings);
    this.fuel = new Int32Array(buildings).fill(-1);
    this.transferTimer = new Int32Array(buildings);
    this.gridSupply = new Int32Array(graph.gridCount);
    this.gridDemand = new Int32Array(graph.gridCount);
    this.offer = new Int32Array(graph.linkCount).fill(-1);
    this.offerCount = new Int32Array(graph.linkCount);
    this.offerSlot = new Int32Array(graph.linkCount).fill(-1);
    this.accepted = new Int32Array(graph.linkCount);
  }
}
