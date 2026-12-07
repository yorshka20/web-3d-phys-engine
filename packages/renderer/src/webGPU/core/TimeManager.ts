import { BufferManager } from './BufferManager';
import { ServiceTokens } from './decorators/DIContainer';
import { Inject, Injectable } from './decorators/inject';
import type { GlobalUniforms } from '../types';
import { BufferType } from './types';
import { persistent } from './resourceGraph';

@Injectable(ServiceTokens.TIME_MANAGER)
export class TimeManager {
  @Inject(ServiceTokens.WEBGPU_DEVICE)
  private accessor device!: GPUDevice;

  @Inject(ServiceTokens.BUFFER_MANAGER)
  private accessor bufferManager!: BufferManager;

  getBuffer() {
    let buffer = this.bufferManager.getBuffer('time_buffer');
    if (!buffer) {
      buffer = this.bufferManager.createCustomBuffer(persistent('time_buffer'), {
        type: BufferType.UNIFORM,
        size: 16,
        usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
      });
    }
    return buffer;
  }

  // The frame's clock is the world's simulation time, so time-driven shading stops when the
  // world's time does. A frozen clock (seconds) pins `time` and zeroes `deltaTime`, so
  // time-driven shading renders the same picture on every frame.
  updateTime(frame: GlobalUniforms, frozenSeconds?: number) {
    const frozen = frozenSeconds !== undefined;
    const time = frozen ? frozenSeconds : frame.time;
    const deltaTime = frozen ? 0 : frame.deltaTime;

    // Create a buffer that matches the shader struct layout exactly
    // We need to handle the mixed data types properly
    const bufferView = new DataView(new ArrayBuffer(16)); // 16 bytes aligned

    // Write time as f32 (4 bytes)
    bufferView.setFloat32(0, time, true); // little-endian
    // Write deltaTime as f32 (4 bytes)
    bufferView.setFloat32(4, deltaTime, true); // little-endian
    // Write frameCount as u32 (4 bytes); max frame count is 2^32 - 1
    bufferView.setUint32(8, frame.frameCount >>> 0, true); // little-endian
    // Write padding as u32 (4 bytes)
    bufferView.setUint32(12, 0, true); // little-endian

    this.device.queue.writeBuffer(this.getBuffer(), 0, bufferView.buffer);
  }
}
