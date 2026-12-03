import { BufferManager } from './BufferManager';
import { ServiceTokens } from './decorators/DIContainer';
import { Inject, Injectable } from './decorators/inject';
import { BufferType } from './types';

@Injectable(ServiceTokens.TIME_MANAGER)
export class TimeManager {
  @Inject(ServiceTokens.WEBGPU_DEVICE)
  private accessor device!: GPUDevice;

  @Inject(ServiceTokens.BUFFER_MANAGER)
  private accessor bufferManager!: BufferManager;

  private startTime = performance.now();
  private lastTime = 0;

  // max frame count is 2^32 - 1
  private frameCount = 0;

  constructor() {
    this.lastTime = 0;
    this.frameCount = 0;
  }

  getBuffer() {
    let buffer = this.bufferManager.getBufferByLabel('time_buffer');
    if (!buffer) {
      buffer = this.bufferManager.createCustomBuffer('time_buffer', {
        type: BufferType.UNIFORM,
        size: 16,
        usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
      });
    }
    return buffer;
  }

  // A frozen clock (seconds) pins `time` and zeroes `deltaTime`, so time-driven shading
  // renders the same picture on every frame.
  updateTime(now: number, frozenSeconds?: number) {
    const frozen = frozenSeconds !== undefined;
    const time = frozen ? frozenSeconds : (now - this.startTime) * 0.001; // convert to seconds
    const deltaTime = frozen ? 0 : (now - this.lastTime) * 0.001;

    // Create a buffer that matches the shader struct layout exactly
    // We need to handle the mixed data types properly
    const bufferView = new DataView(new ArrayBuffer(16)); // 16 bytes aligned

    // Write time as f32 (4 bytes)
    bufferView.setFloat32(0, time, true); // little-endian
    // Write deltaTime as f32 (4 bytes)
    bufferView.setFloat32(4, deltaTime, true); // little-endian
    // Write frameCount as u32 (4 bytes)
    bufferView.setUint32(8, this.frameCount, true); // little-endian
    // Write padding as u32 (4 bytes)
    bufferView.setUint32(12, 0, true); // little-endian

    this.device.queue.writeBuffer(this.getBuffer(), 0, bufferView.buffer);

    this.lastTime = now;
    this.frameCount++;
  }
}
