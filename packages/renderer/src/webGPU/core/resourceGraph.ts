/**
 * Who keeps which GPU resource alive, and the one way any of them is released.
 *
 * Nodes are resource ids. Two kinds carry no GPU object:
 * - roots: `entity:<numericId>` and `asset:<assetId>`. Releasing a root is the only release
 *   anything outside this module asks for.
 * - identity keys (RenderData's geometryId / uniformKey / skinKey / materialKey, a particle
 *   batchKey): each belongs to the root its OwnedKey names, declared when the first resource is
 *   created under it.
 *
 * Two kinds of edges:
 * - holds: a resource lives while ANY of its holders lives. A scoped resource is held by its
 *   key, the key by its owner. Sharing is just more holders.
 * - needs: a resource dies when ANY resource it needs dies. A bind group needs the buffers and
 *   textures in its entries, so nothing ever binds a destroyed one.
 *
 * A resource's lifecycle is stated by the id it is created with, at the call that creates it
 * (one creation method makes resources of both kinds, so a method cannot state it):
 * - persistent(id): no one holds it; it lives as long as the renderer (a layout, a sampler, a
 *   default texture, a shared empty buffer).
 * - scoped(key, part): it lives as long as its key, the key as long as its owner.
 */

/** An identity key and the root it belongs to; a key that is itself a root has no owner. */
export interface OwnedKey {
  readonly key: string;
  readonly owner?: string;
}

export function ownedKey(key: string, owner?: string): OwnedKey {
  return { key, owner };
}

export interface PersistentResourceId {
  readonly lifecycle: 'persistent';
  readonly id: string;
}

export interface ScopedResourceId {
  readonly lifecycle: 'scoped';
  readonly id: string;
  readonly key: OwnedKey;
}

export type ResourceId = PersistentResourceId | ScopedResourceId;

export function persistent(id: string): PersistentResourceId {
  return { lifecycle: 'persistent', id };
}

/** A resource under `key` (`<key>/<part>`), or, with no part, one standing for the key itself. */
export function scoped(key: OwnedKey, part?: string): ScopedResourceId {
  return {
    lifecycle: 'scoped',
    id: part === undefined ? key.key : `${key.key}/${part}`,
    key,
  };
}

/** A resource belonging with `id`: released with it, its id `<id>/<part>`. */
export function under<T extends ResourceId>(id: T, part: string): T {
  return { ...id, id: `${id.id}/${part}` };
}

/** What a lookup names a resource by: its id, or the id it was created with. */
export type ResourceRef = string | ResourceId;

export function refId(ref: ResourceRef): string {
  return typeof ref === 'string' ? ref : ref.id;
}

export function entityRoot(entityId: number): string {
  return `entity:${entityId}`;
}

export function assetRoot(assetId: string): string {
  return `asset:${assetId}`;
}

/** What a node is stored in: whatever created it can forget it. */
export interface ResourceOwner {
  forget(id: string): void;
}

interface ResourceNode {
  owner?: ResourceOwner;
  object?: object;
  holders: Set<string>;
  holds: Set<string>;
  needs: Set<string>;
  neededBy: Set<string>;
}

export class ResourceGraph {
  private readonly nodes = new Map<string, ResourceNode>();
  private readonly ids = new WeakMap<object, string>();
  private readonly releasing = new Set<string>();
  private readonly retired: object[] = [];

  /** Files a created object under `id`, held by `key` when it was created under one. */
  track(id: string, object: object, owner: ResourceOwner, key?: string): void {
    const node = this.node(id);
    node.object = object;
    node.owner = owner;
    this.ids.set(object, id);
    if (key !== undefined && key !== id) this.hold(id, key);
  }

  /** Another object standing for `id` (a texture's view): needing it needs `id`. */
  alias(object: object, id: string): void {
    this.ids.set(object, id);
  }

  idOf(object: object): string | undefined {
    return this.ids.get(object);
  }

  hold(id: string, holder: string): void {
    const node = this.node(id);
    if (node.holders.has(holder)) return;
    node.holders.add(holder);
    this.node(holder).holds.add(id);
  }

  need(id: string, needed: string): void {
    if (id === needed) return;
    this.node(id).needs.add(needed);
    this.node(needed).neededBy.add(id);
  }

  /** Marks a root (or any node) for release at the next collect. */
  release(id: string): void {
    this.releasing.add(id);
  }

  /**
   * Releases a node now, with everything that falls with it, and destroys their objects at
   * the next collect: for a resource replaced in place (a buffer that grew) — the cache must
   * stop handing it out at once, while in-flight frames may still reference it.
   */
  retire(id: string): void {
    this.drop(id, this.retired);
  }

  /**
   * Releases what was marked and everything that falls with it; returns the objects to
   * destroy. Must run while no frame or preload is encoding: one may hold any of them.
   */
  collect(): object[] {
    const destroyed = this.retired.splice(0);
    const marked = [...this.releasing];
    this.releasing.clear();
    for (const id of marked) this.drop(id, destroyed);
    return destroyed;
  }

  has(id: string): boolean {
    return this.nodes.has(id);
  }

  get size(): number {
    return this.nodes.size;
  }

  private drop(id: string, destroyed: object[]): void {
    const node = this.nodes.get(id);
    if (!node) return;
    this.unlink(id, node);
    if (node.object) destroyed.push(node.object);
    for (const held of node.holds) {
      const child = this.nodes.get(held);
      if (!child) continue;
      child.holders.delete(id);
      if (child.holders.size === 0) this.drop(held, destroyed);
    }
    for (const dependent of node.neededBy) this.drop(dependent, destroyed);
  }

  private unlink(id: string, node: ResourceNode): void {
    this.nodes.delete(id);
    node.owner?.forget(id);
    for (const holder of node.holders) this.nodes.get(holder)?.holds.delete(id);
    for (const needed of node.needs) this.nodes.get(needed)?.neededBy.delete(id);
  }

  private node(id: string): ResourceNode {
    let node = this.nodes.get(id);
    if (!node) {
      node = { holders: new Set(), holds: new Set(), needs: new Set(), neededBy: new Set() };
      this.nodes.set(id, node);
    }
    return node;
  }
}
