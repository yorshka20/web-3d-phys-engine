import type { ParticleBatch, RenderData } from '../../frame/types';
import {
  assetRoot,
  entityRoot,
  type OwnedKey,
  ownedKey,
  scoped,
  type ScopedResourceId,
} from './resourceGraph';

// The roots a draw's identity keys belong to (docs/renderer-frame-contract.md, "Ownership").
// A manager names a key through these when it creates the key's first resource, so a key's
// owner is declared once, where its resources are made.

export type DrawOwner = { readonly entityId?: number; readonly assetId?: string };

function entityOf(draw: DrawOwner): string | undefined {
  return draw.entityId !== undefined && draw.entityId >= 0 ? entityRoot(draw.entityId) : undefined;
}

function assetOf(draw: DrawOwner): string | undefined {
  return draw.assetId !== undefined ? assetRoot(draw.assetId) : undefined;
}

/**
 * A uniformKey or skinKey: the drawing entity's own transform slot or palette. A preload's
 * stand-in draws have no entity; theirs go with the asset.
 */
export function instanceKey(draw: DrawOwner, key: string): OwnedKey {
  return ownedKey(key, entityOf(draw) ?? assetOf(draw));
}

/**
 * A geometryId or materialKey: the asset's, shared by every entity drawing it. A draw without
 * an asset (a procedural mesh) owns them through its entity; one with neither (a library
 * effect's particles) leaves them to the renderer.
 */
export function dataKey(draw: DrawOwner, key: string): OwnedKey {
  return ownedKey(key, assetOf(draw) ?? entityOf(draw));
}

/** A batch's own buffers (a particle or an instance batch): its entity's. */
export function batchKey(batch: Pick<ParticleBatch, 'batchKey' | 'entityId'>): OwnedKey {
  return ownedKey(batch.batchKey, entityOf(batch));
}

/** The id a draw's geometry is created under. */
export function drawGeometryId(
  draw: DrawOwner & { readonly geometryId: string },
): ScopedResourceId {
  return scoped(dataKey(draw, draw.geometryId));
}
