import type { InstanceStream } from '../../../frame/factory';
import { MESH_INSTANCE_FLOATS } from '../../../frame/types';
import type { BufferManager } from '../../core/BufferManager';
import { entityRoot, ownedKey, scoped } from '../../core/resourceGraph';
import { BufferType } from '../../core/types';

/** drawIndexedIndirect's arguments: index count, instance count, first index, base vertex, first instance. */
export const INDIRECT_DRAW_BYTES = 20;
/** Byte offset of the instance count in one draw's arguments. */
export const INDIRECT_INSTANCE_COUNT = 4;

/** Room for `count` records, grown in powers of two so a rising count reallocates rarely. */
export function growCapacity(count: number): number {
  return Math.max(64, 2 ** Math.ceil(Math.log2(Math.max(1, count))));
}

/**
 * A stream's buffers, its entity's: the records (vertex buffer 1 of the batches drawing it, a
 * storage buffer of the stage writing it) and one indirect draw per batch. The stage writing it
 * and the batches drawing it find them here, whichever runs first.
 */
export function instanceStreamBuffers(
  bufferManager: BufferManager,
  stream: InstanceStream,
): { records: GPUBuffer; args: GPUBuffer } {
  const key = ownedKey(stream.key, entityRoot(stream.entityId));
  return {
    records: bufferManager.sizedBuffer(scoped(key, 'records'), {
      type: BufferType.STORAGE,
      size: growCapacity(stream.capacity) * MESH_INSTANCE_FLOATS * 4,
      usage: GPUBufferUsage.VERTEX | GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC,
    }),
    args: bufferManager.sizedBuffer(scoped(key, 'args'), {
      type: BufferType.STORAGE,
      size: Math.max(1, stream.draws) * INDIRECT_DRAW_BYTES,
      usage:
        GPUBufferUsage.INDIRECT |
        GPUBufferUsage.STORAGE |
        GPUBufferUsage.COPY_DST |
        GPUBufferUsage.COPY_SRC,
    }),
  };
}
