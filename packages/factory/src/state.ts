import type { FactoryGraph } from './graph';

export const STATUS_IDLE = 0;
export const STATUS_WORKING = 1;
export const STATUS_BLOCKED = 2;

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

  /** Per link: the item offered this tick (-1 none), the source slot it comes from, and whether the receiver took it. */
  readonly offer: Int32Array;
  readonly offerSlot: Int32Array;
  readonly accepted: Uint8Array;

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
    this.offer = new Int32Array(graph.linkCount).fill(-1);
    this.offerSlot = new Int32Array(graph.linkCount).fill(-1);
    this.accepted = new Uint8Array(graph.linkCount);
  }
}
