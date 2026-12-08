import { Inject, Injectable, SmartResource } from './decorators';
import { ServiceTokens } from './decorators/DIContainer';
import { type ResourceId, type ResourceRef } from './resourceGraph';
import { WebGPUResourceManager } from './ResourceManager';
import { storedResource, storeOf } from './decorators/resourceStore';
import { BufferDescriptor, BufferType } from './types';
import { ResourceType } from './types/constant';

/**
 * WebGPU buffer manager
 * responsible for creating, managing, and updating various types of GPU buffer
 */
@Injectable(ServiceTokens.BUFFER_MANAGER)
export class BufferManager {
  @Inject(ServiceTokens.RESOURCE_MANAGER)
  private accessor resourceManager!: WebGPUResourceManager;

  @Inject(ServiceTokens.WEBGPU_DEVICE)
  private accessor device!: GPUDevice;

  //  statistics
  private totalAllocated: number = 0;
  private totalActive: number = 0;

  /**
   * Get resource manager
   */
  getResourceManager(): WebGPUResourceManager | undefined {
    return this.resourceManager;
  }

  /**
   * create custom buffer with automatic resource registration
   *
   * @param label buffer label
   * @param descriptor buffer descriptor
   * @returns created GPU buffer
   */
  @SmartResource(ResourceType.BUFFER, {
    cache: true,
  })
  createCustomBuffer(label: ResourceId, descriptor: BufferDescriptor): GPUBuffer {
    return this.createBuffer(label, descriptor);
  }

  /**
   * create buffer (private method - no caching)
   *
   * @param label buffer label
   * @param descriptor buffer descriptor
   * @returns created GPU buffer
   */
  private createBuffer(id: ResourceId, descriptor: BufferDescriptor): GPUBuffer {
    const label = id.id;
    // WebGPU requires buffer sizes to be aligned to 4-byte boundaries
    const alignedSize = Math.ceil(descriptor.size / 4) * 4;

    const buffer = this.device.createBuffer({
      size: Number(alignedSize),
      usage: descriptor.usage,
      mappedAtCreation: descriptor.mappedAtCreation || false,
      label,
    });

    this.totalAllocated += alignedSize;
    this.totalActive += alignedSize;

    return buffer;
  }

  /**
   * create vertex buffer
   * @param label buffer label
   * @param descriptor vertex buffer descriptor
   * @returns vertex buffer
   */
  @SmartResource(ResourceType.BUFFER, {
    cache: true,
  })
  createVertexBuffer(label: ResourceId, descriptor: { data: ArrayBuffer }): GPUBuffer {
    // Ensure buffer size is multiple of 4 bytes for WebGPU alignment requirement
    const alignedSize = Math.ceil(descriptor.data.byteLength / 4) * 4;

    const buffer = this.createBuffer(label, {
      type: BufferType.VERTEX,
      size: alignedSize,
      usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST,
    });

    // Create aligned data buffer if needed
    if (alignedSize > descriptor.data.byteLength) {
      const alignedData = new ArrayBuffer(alignedSize);
      const alignedView = new Uint8Array(alignedData);
      const originalView = new Uint8Array(descriptor.data);
      alignedView.set(originalView);
      this.device.queue.writeBuffer(buffer, 0, alignedData);
    } else {
      this.device.queue.writeBuffer(buffer, 0, descriptor.data);
    }

    return buffer;
  }

  /**
   * create index buffer
   * @param label buffer label
   * @param descriptor index buffer descriptor
   * @returns index buffer
   */
  @SmartResource(ResourceType.BUFFER, {
    cache: true,
  })
  createIndexBuffer(label: ResourceId, descriptor: { data: ArrayBuffer }): GPUBuffer {
    // Ensure buffer size is multiple of 4 bytes for WebGPU alignment requirement
    const alignedSize = Math.ceil(descriptor.data.byteLength / 4) * 4;

    const buffer = this.createBuffer(label, {
      type: BufferType.INDEX,
      size: alignedSize,
      usage: GPUBufferUsage.INDEX | GPUBufferUsage.COPY_DST,
    });

    // Create aligned data buffer if needed
    if (alignedSize > descriptor.data.byteLength) {
      const alignedData = new ArrayBuffer(alignedSize);
      const alignedView = new Uint8Array(alignedData);
      const originalView = new Uint8Array(descriptor.data);
      alignedView.set(originalView);
      this.device.queue.writeBuffer(buffer, 0, alignedData);
    } else {
      this.device.queue.writeBuffer(buffer, 0, descriptor.data);
    }

    return buffer;
  }

  /**
   * create uniform buffer
   * @param label buffer label
   * @param descriptor uniform buffer descriptor
   * @returns uniform buffer
   */
  @SmartResource(ResourceType.BUFFER, {
    cache: true,
  })
  createUniformBuffer(label: ResourceId, descriptor: { data: ArrayBuffer }): GPUBuffer {
    const buffer = this.createBuffer(label, {
      type: BufferType.UNIFORM,
      size: descriptor.data.byteLength,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    });

    this.device.queue.writeBuffer(buffer, 0, descriptor.data);
    return buffer;
  }

  /**
   * create storage buffer
   * @param label buffer label
   * @param descriptor storage buffer descriptor
   * @returns storage buffer
   */
  @SmartResource(ResourceType.BUFFER, {})
  createStorageBuffer(label: ResourceId, descriptor: { data: ArrayBuffer }): GPUBuffer {
    const buffer = this.createBuffer(label, {
      type: BufferType.STORAGE,
      size: descriptor.data.byteLength,
      usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST | GPUBufferUsage.COPY_SRC,
    });

    this.device.queue.writeBuffer(buffer, 0, descriptor.data);
    return buffer;
  }

  /**
   * create staging buffer
   * @param label buffer label
   * @param descriptor staging buffer descriptor
   * @returns staging buffer
   */
  @SmartResource(ResourceType.BUFFER, {
    pool: true,
  })
  createStagingBuffer(label: ResourceId, descriptor: { size: number }): GPUBuffer {
    return this.createBuffer(label, {
      type: BufferType.STAGING,
      size: descriptor.size,
      usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST,
    });
  }

  /**
   * update buffer data
   * @param buffer buffer to update
   * @param data new data
   * @param offset offset
   */
  updateBuffer(buffer: GPUBuffer, data: ArrayBuffer, offset: number = 0): void {
    // Ensure offset is aligned to 4 bytes
    const alignedOffset = Math.floor(offset / 4) * 4;

    // Ensure data size is aligned to 4 bytes
    const alignedDataSize = Math.ceil(data.byteLength / 4) * 4;

    // If the original data size doesn't match the aligned size, we need to pad it
    if (data.byteLength !== alignedDataSize) {
      const paddedData = new ArrayBuffer(alignedDataSize);
      const originalView = new Uint8Array(data);
      const paddedView = new Uint8Array(paddedData);
      paddedView.set(originalView);
      this.device.queue.writeBuffer(buffer, alignedOffset, paddedData);
    } else {
      this.device.queue.writeBuffer(buffer, alignedOffset, data);
    }
  }

  /**
   * read buffer data
   * @description: read buffer data from GPU to CPU. this will create a staging buffer and destroy it after use
   * @param buffer buffer to read
   * @param offset offset
   * @param size size
   * @returns Promise<ArrayBuffer>
   */
  async readBuffer(buffer: GPUBuffer, offset: number = 0, size?: number): Promise<ArrayBuffer> {
    const readSize = size || buffer.size;

    // Ensure offset is aligned to 4 bytes
    const alignedOffset = Math.floor(offset / 4) * 4;

    // Ensure read size is aligned to 4 bytes
    const alignedReadSize = Math.ceil(readSize / 4) * 4;

    // create staging buffer. will be destroyed after use
    const stagingBuffer = this.device.createBuffer({
      size: alignedReadSize,
      usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST,
      label: 'stagingBuffer',
    });
    // copy data to staging buffer
    const commandEncoder = this.device.createCommandEncoder();
    commandEncoder.copyBufferToBuffer(buffer, alignedOffset, stagingBuffer, 0, alignedReadSize);
    this.device.queue.submit([commandEncoder.finish()]);

    // map and read data
    await stagingBuffer.mapAsync(GPUMapMode.READ);
    const copyArrayBuffer = stagingBuffer.getMappedRange();
    const result = copyArrayBuffer.slice(0, readSize);
    stagingBuffer.unmap();

    // clean up staging buffer
    stagingBuffer.destroy();

    return result;
  }

  /**
   * copy buffer
   * @param source source buffer
   * @param destination destination buffer
   * @param sourceOffset source offset
   * @param destinationOffset destination offset
   * @param size size
   */
  copyBuffer(
    source: GPUBuffer,
    destination: GPUBuffer,
    sourceOffset: number = 0,
    destinationOffset: number = 0,
    size?: number,
  ): void {
    const copySize =
      size || Math.min(source.size - sourceOffset, destination.size - destinationOffset);

    // Ensure offsets are aligned to 4 bytes
    const alignedSourceOffset = Math.floor(sourceOffset / 4) * 4;
    const alignedDestOffset = Math.floor(destinationOffset / 4) * 4;

    // Ensure copy size is aligned to 4 bytes
    const alignedCopySize = Math.floor(copySize / 4) * 4;

    const commandEncoder = this.device.createCommandEncoder();
    commandEncoder.copyBufferToBuffer(
      source,
      alignedSourceOffset,
      destination,
      alignedDestOffset,
      alignedCopySize,
    );
    this.device.queue.submit([commandEncoder.finish()]);
  }

  /** The buffer created under `id`, while it exists. */
  getBuffer(id: ResourceRef): GPUBuffer | undefined {
    return storedResource<GPUBuffer>(this, id);
  }

  /**
   * The buffer under `id`, replaced by a new one when it is smaller than `descriptor.size`: for
   * a buffer whose contents grow (a count that follows the scene, a recompiled table). The old
   * buffer is retired, so a frame still using it keeps it valid.
   */
  sizedBuffer(id: ResourceId, descriptor: BufferDescriptor): GPUBuffer {
    const buffer = this.getBuffer(id);
    if (buffer && buffer.size >= descriptor.size) return buffer;
    if (buffer) this.retireBuffer(id);
    return this.createCustomBuffer(id, descriptor);
  }

  /**
   * Takes the buffer created under `id` out of the cache now and destroys it once no frame can
   * still be using it: for a buffer replaced by a larger one under the same id.
   */
  retireBuffer(id: ResourceId): void {
    this.resourceManager.graph.retire(id.id);
  }

  /** Bytes of every buffer created here, and of those not released since. */
  getMemoryUsage(): { allocated: number; active: number } {
    return { allocated: this.totalAllocated, active: this.totalActive };
  }

  resourceForgotten(resource: object): void {
    this.totalActive -= (resource as GPUBuffer).size;
  }

  onDestroy(): void {
    for (const { resource } of storeOf(this).values()) {
      (resource as GPUBuffer).destroy();
    }
    storeOf(this).clear();
    this.totalAllocated = 0;
    this.totalActive = 0;
  }
}
