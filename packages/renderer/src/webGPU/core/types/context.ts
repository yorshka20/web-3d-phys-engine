import { InstanceDescriptor } from './descriptor';

export interface WebGPUContextOptions {
  powerPreference?: GPUPowerPreference;
  forceFallbackAdapter?: boolean;
  requiredFeatures?: GPUDeviceDescriptor['requiredFeatures'];
  // Requested where the adapter has them, left out where it does not
  optionalFeatures?: readonly GPUFeatureName[];
  requiredLimits?: Record<string, number>;
}

/**
 * buffer pool item interface
 */
export interface BufferPoolItem {
  buffer: GPUBuffer;
  size: number;
  inUse: boolean;
  lastUsed: number;
}

export interface RenderBatch {
  id: string;
  instances: InstanceDescriptor[];
}
