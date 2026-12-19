/**
 * A body dressed from a wardrobe: a complete body, items worn over it by slot, and what of the
 * body and of the items is drawn under an outfit. Nothing here knows a game or an entity: a set's
 * reader gives the body and the items, entities/wardrobe.ts draws what these functions answer.
 */

/** A complete body's triangles, numbered across the mesh nodes that draw it. */
export interface WardrobeBody {
  triangles: number;
  nodes: readonly {
    node: string;
    // What the node is of the body (skin, an undergarment): an item stands in for a region whole
    region: string;
    triangles: number;
    // The number of the node's first triangle among the body's
    firstTriangle: number;
  }[];
}

/** When a node of an item is drawn; every key named has to hold. */
export interface WardrobeCondition {
  // By slot: something is worn there (true) or nothing is (false)
  worn?: Readonly<Record<string, boolean>>;
  // By slot: what is worn there is (true) or is not (false) of this item's own source
  sameSource?: Readonly<Record<string, boolean>>;
}

export interface WardrobeItemNode {
  node: string;
  when?: WardrobeCondition;
  // For each triangle of the node the body triangle it lies over (0xffff: none): the node is
  // hidden with the body where an item of another source hides the body
  under?: Uint16Array;
}

/** A thing to wear: mesh nodes of the model it comes from (its source), worn in one slot. */
export interface WardrobeItem {
  id: string;
  slot: string;
  source: string;
  nodes: readonly WardrobeItemNode[];
  // A bit for each body triangle, low bit first: set where the item covers the body
  hides?: Uint8Array;
  // Regions of the body the item draws for itself
  replaces?: readonly string[];
}

/** An item as a catalog lists it, before its source is loaded. */
export interface WardrobeEntry {
  id: string;
  slot: string;
  source: string;
}

/** What is worn: the item in each slot. A slot absent is empty. */
export type Outfit = Readonly<Record<string, string>>;

/** The items of `items` that `outfit` wears. */
export function wornItems(items: Iterable<WardrobeItem>, outfit: Outfit): WardrobeItem[] {
  return [...items].filter((item) => outfit[item.slot] === item.id);
}

/** The nodes of `item` drawn with everything in `worn` on. */
export function drawnNodes(item: WardrobeItem, worn: readonly WardrobeItem[]): WardrobeItemNode[] {
  const bySlot = new Map(worn.map((other) => [other.slot, other]));
  const holds = ({ worn: on, sameSource }: WardrobeCondition) =>
    Object.entries(on ?? {}).every(([slot, wanted]) => bySlot.has(slot) === wanted) &&
    Object.entries(sameSource ?? {}).every(
      ([slot, wanted]) => (bySlot.get(slot)?.source === item.source) === wanted,
    );
  return item.nodes.filter(({ when }) => !when || holds(when));
}

/** The body triangles `items` cover between them, a bit each. */
export function hiddenBody(body: WardrobeBody, items: readonly WardrobeItem[]): Uint8Array {
  const hidden = new Uint8Array(Math.ceil(body.triangles / 8));
  for (const { id, hides } of items) {
    if (!hides) continue;
    if (hides.length < hidden.length) {
      throw new Error(
        `[wardrobe] item ${id} hides ${hides.length * 8} triangles of ${body.triangles}`,
      );
    }
    for (let i = 0; i < hidden.length; i++) hidden[i] |= hides[i];
  }
  return hidden;
}

const isHidden = (hidden: Uint8Array, triangle: number) =>
  (hidden[triangle >> 3] & (1 << (triangle & 7))) !== 0;

/**
 * What is drawn of each node of the body: its triangles left showing, in its own count, or
 * nothing for a node no triangle of which shows or whose region an item stands in for.
 */
export function bodyTriangles(
  body: WardrobeBody,
  hidden: Uint8Array,
  replaced: ReadonlySet<string>,
): Map<string, Uint32Array> {
  const drawn = new Map<string, Uint32Array>();
  for (const { node, region, triangles, firstTriangle } of body.nodes) {
    if (replaced.has(region)) continue;
    const kept: number[] = [];
    for (let i = 0; i < triangles; i++) if (!isHidden(hidden, firstTriangle + i)) kept.push(i);
    if (kept.length) drawn.set(node, Uint32Array.from(kept));
  }
  return drawn;
}

/**
 * The triangles of an item's node left showing where `hidden` covers the body under it
 * (WardrobeItemNode.under); undefined when all of them are.
 */
export function trianglesOver(under: Uint16Array, hidden: Uint8Array): Uint32Array | undefined {
  const kept: number[] = [];
  under.forEach((triangle, i) => {
    if (triangle === 0xffff || !isHidden(hidden, triangle)) kept.push(i);
  });
  return kept.length === under.length ? undefined : Uint32Array.from(kept);
}
