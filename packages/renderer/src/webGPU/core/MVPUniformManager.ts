import { FrameData, RenderData, RenderEnvironmentEffect } from '../../frame/types';
import { mat4 } from 'gl-matrix';
import { BindGroupManager } from './BindGroupManager';
import { BufferManager } from './BufferManager';
import { ServiceTokens } from './decorators/DIContainer';
import { Inject, Injectable } from './decorators/inject';
import { BufferType } from './types';
import { GeometryCacheItem } from './types/geometry';

const IDENTITY = mat4.create();

/**
 * MVP Uniform Manager
 *
 * Responsibilities:
 * - Manage MVP (Model-View-Projection) uniform buffers and bind groups
 * - Calculate MVP matrices and camera data for rendering
 * - Provide efficient buffer reuse and management
 * - Handle per-object MVP uniform updates
 */
@Injectable(ServiceTokens.MVP_UNIFORM_MANAGER)
export class MVPUniformManager {
  @Inject(ServiceTokens.WEBGPU_DEVICE)
  private accessor device!: GPUDevice;

  @Inject(ServiceTokens.BUFFER_MANAGER)
  private accessor bufferManager!: BufferManager;

  @Inject(ServiceTokens.BIND_GROUP_MANAGER)
  private accessor bindGroupManager!: BindGroupManager;

  // Cache for MVP buffers and bind groups, keyed by RenderData.uniformKey (one per draw
  // instance — never share a buffer across draws with different matrices: every
  // queue.writeBuffer lands before the frame's submit, so sharing is last-write-wins)
  private mvpBuffers = new Map<string, GPUBuffer>();
  private mvpBindGroups = new Map<string, GPUBindGroup>();

  // Joint palettes, keyed by RenderData.skinKey (one skeleton, many draws) plus the frame in
  // which each was last uploaded, so a character's primitives share a single writeBuffer.
  private jointBuffers = new Map<string, GPUBuffer>();
  private jointUploadFrames = new Map<string, number>();
  private identityJointBuffer?: GPUBuffer;

  // Morph weights, keyed by RenderData.uniformKey (glTF weights belong to the mesh instance,
  // which every primitive of it shares), uploaded at most once per frame like the palette.
  // The deltas themselves are per geometry (GeometryCacheItem.morphBuffer).
  private morphWeightBuffers = new Map<string, GPUBuffer>();
  private morphUploadFrames = new Map<string, number>();
  private noMorphTargetsBuffer?: GPUBuffer;
  private noMorphWeightsBuffer?: GPUBuffer;

  // Sub-pixel projection offset in NDC units for the frame being encoded (TAA jitter). Applied
  // to every draw's projection here, so the prepass, the forward pass and the HGRP stages
  // all see the same jittered camera; the camera data itself stays unjittered for the TAA
  // reprojection.
  private projectionJitter: [number, number] = [0, 0];

  private worldSpaceBuffer?: GPUBuffer;
  private worldSpaceUploadFrame?: number;
  private readonly jitteredProjection = mat4.create();

  // Constants for uniform buffer layout
  private readonly MVP_BUFFER_SIZE = 416; // 104 floats × 4 bytes
  private readonly FLOATS_PER_MATRIX = 16;
  private readonly FLOATS_PER_VECTOR = 4;

  /**
   * Initialize the MVP uniform manager
   */
  async initialize(): Promise<void> {
    this.initializeBindGroupLayout();
  }

  /**
   * Initialize the MVP bind group layout
   */
  private initializeBindGroupLayout(): void {
    this.bindGroupManager.createBindGroupLayout('mvpBindGroupLayout', {
      entries: [
        {
          binding: 0,
          visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT,
          buffer: { type: 'uniform' },
        },
        // Skeletal joint palette. It shares group 1 with the model matrix because both are
        // this draw's vertex transform, and because WebGPU caps maxBindGroups at 4 — the
        // HGRP pipelines already use time/mvp/material/frame. Shaders that do no skinning
        // simply do not declare it (a layout may carry more entries than a shader uses).
        // Fragment-visible as well: the HGRP face shader reads the head joint's entry to
        // build its object frame (hgrp_object_to_world).
        {
          binding: 1,
          visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT,
          buffer: { type: 'read-only-storage' },
        },
        // Morph targets of the drawn geometry and the instance's weights
        // (core/gltf_morphing.wgsl). Like the palette, every draw binds them: a geometry
        // without targets gets a header saying zero targets, and the shader's loop never runs.
        {
          binding: 2,
          visibility: GPUShaderStage.VERTEX,
          buffer: { type: 'read-only-storage' },
        },
        {
          binding: 3,
          visibility: GPUShaderStage.VERTEX,
          buffer: { type: 'read-only-storage' },
        },
      ],
      label: 'MVP Bind Group Layout',
    });
  }

  /**
   * The palette bound by every draw that is not skinned: a single identity matrix, so the
   * default vertex attributes (joint 0, weight 1) skin to a no-op.
   */
  private getIdentityJointBuffer(): GPUBuffer {
    if (!this.identityJointBuffer) {
      this.identityJointBuffer = this.bufferManager.createCustomBuffer('Joint_Palette_Identity', {
        type: BufferType.STORAGE,
        size: 64,
        usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
      });
      this.device.queue.writeBuffer(this.identityJointBuffer, 0, new Float32Array(mat4.create()));
    }
    return this.identityJointBuffer;
  }

  // A GLTFMorphTargets header with target_count 0 plus the one array element the binding's
  // minimum size asks for
  private getNoMorphTargetsBuffer(): GPUBuffer {
    if (!this.noMorphTargetsBuffer) {
      this.noMorphTargetsBuffer = this.bufferManager.createCustomBuffer('Morph_Targets_None', {
        type: BufferType.STORAGE,
        size: 32,
        usage: GPUBufferUsage.STORAGE,
      });
    }
    return this.noMorphTargetsBuffer;
  }

  private getNoMorphWeightsBuffer(): GPUBuffer {
    if (!this.noMorphWeightsBuffer) {
      this.noMorphWeightsBuffer = this.bufferManager.createCustomBuffer('Morph_Weights_None', {
        type: BufferType.STORAGE,
        size: 16,
        usage: GPUBufferUsage.STORAGE,
      });
    }
    return this.noMorphWeightsBuffer;
  }

  /**
   * Get or create the joint palette buffer for a skin instance. Sized from the first upload:
   * a skeleton's joint count is fixed by its asset, so growth would mean a different skin.
   */
  private getOrCreateJointBuffer(skinKey: string, byteLength: number): GPUBuffer {
    let buffer = this.jointBuffers.get(skinKey);
    if (!buffer) {
      buffer = this.bufferManager.createCustomBuffer(`Joint_Palette_${skinKey}`, {
        type: BufferType.STORAGE,
        size: byteLength,
        usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
      });
      this.jointBuffers.set(skinKey, buffer);
    }
    return buffer;
  }

  /**
   * Get or create MVP buffer for a draw instance
   */
  getOrCreateMVPBuffer(uniformKey: string): GPUBuffer {
    const bufferLabel = `MVP_Buffer_${uniformKey}`;

    if (!this.mvpBuffers.has(uniformKey)) {
      const buffer = this.bufferManager.createCustomBuffer(bufferLabel, {
        type: BufferType.UNIFORM,
        size: Number(this.MVP_BUFFER_SIZE),
        usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
      });
      this.mvpBuffers.set(uniformKey, buffer);
    }

    return this.mvpBuffers.get(uniformKey)!;
  }

  /**
   * Get or create MVP bind group for a draw instance. The cache key pairs the draw instance
   * with its skin and, for a morphed primitive, its geometry: the same transform slot bound to
   * a different palette or different morph targets is a different group.
   */
  private getOrCreateMVPBindGroup(
    renderable: RenderData,
    geometry: GeometryCacheItem,
    jointBuffer: GPUBuffer,
    morphWeightBuffer: GPUBuffer,
  ): GPUBindGroup {
    const uniformKey = renderable.uniformKey;
    const cacheKey = `${mvpBindingKey(renderable, geometry)}|${renderable.skinKey ?? ''}`;
    if (!this.mvpBindGroups.has(cacheKey)) {
      const mvpBuffer = this.getOrCreateMVPBuffer(uniformKey);
      const bindGroupLabel = `MVP_BindGroup_${cacheKey}`;

      const mvpBindGroupLayout = this.bindGroupManager.getBindGroupLayout('mvpBindGroupLayout');
      if (!mvpBindGroupLayout) {
        throw new Error('MVP bind group layout not found');
      }

      const bindGroup = this.bindGroupManager.createBindGroup(bindGroupLabel, {
        layout: mvpBindGroupLayout,
        entries: [
          {
            binding: 0,
            resource: { buffer: mvpBuffer },
          },
          {
            binding: 1,
            resource: { buffer: jointBuffer },
          },
          {
            binding: 2,
            resource: { buffer: geometry.morphBuffer ?? this.getNoMorphTargetsBuffer() },
          },
          {
            binding: 3,
            resource: { buffer: morphWeightBuffer },
          },
        ],
        label: bindGroupLabel,
      });

      this.mvpBindGroups.set(cacheKey, bindGroup);
    }

    return this.mvpBindGroups.get(cacheKey)!;
  }

  setProjectionJitter(ndcX: number, ndcY: number): void {
    this.projectionJitter[0] = ndcX;
    this.projectionJitter[1] = ndcY;
  }

  // The camera projection with the frame's jitter folded in. Column-major: elements 8 and 9
  // multiply view z into clip x/y, and clip w is -z, so adding d there shifts NDC by -d.
  private projectionFor(camera: FrameData['scene']['camera']): Float32Array {
    const [jx, jy] = this.projectionJitter;
    if (jx === 0 && jy === 0) {
      return camera.projectionMatrix;
    }
    mat4.copy(this.jitteredProjection, camera.projectionMatrix);
    this.jitteredProjection[8] -= jx;
    this.jitteredProjection[9] -= jy;
    return this.jitteredProjection as unknown as Float32Array;
  }

  /**
   * Update MVP uniform data for a renderable and return the bind group. A pass binds it again
   * only when mvpBindingKey changes.
   */
  updateMVPUniforms(
    renderable: RenderData,
    geometry: GeometryCacheItem,
    frameData: FrameData,
  ): GPUBindGroup {
    const mvpBuffer = this.getOrCreateMVPBuffer(renderable.uniformKey);
    const jointBuffer = this.updateJointPalette(renderable, frameData);
    const morphWeightBuffer = this.updateMorphWeights(renderable, geometry, frameData);
    const mvpBindGroup = this.getOrCreateMVPBindGroup(
      renderable,
      geometry,
      jointBuffer,
      morphWeightBuffer,
    );

    // Calculate MVP matrix and camera data
    const uniformData = this.calculateMVPUniformData(
      renderable.worldMatrix,
      renderable.normalMatrix,
      frameData,
      renderable.environmentEffect,
    );

    // Update the buffer
    this.device.queue.writeBuffer(mvpBuffer, 0, uniformData.buffer);

    return mvpBindGroup;
  }

  /**
   * Upload a skinned renderable's joint palette at most once per frame — every primitive of
   * a character carries the same skinKey and the same matrix array.
   */
  private updateJointPalette(renderable: RenderData, frameData: FrameData): GPUBuffer {
    const { skinKey, boneMatrices } = renderable;
    if (!skinKey || !boneMatrices) {
      return this.getIdentityJointBuffer();
    }

    const buffer = this.getOrCreateJointBuffer(skinKey, boneMatrices.byteLength);
    const frame = frameData.globalUniforms.frameCount;
    if (this.jointUploadFrames.get(skinKey) !== frame) {
      this.device.queue.writeBuffer(buffer, 0, boneMatrices);
      this.jointUploadFrames.set(skinKey, frame);
    }
    return buffer;
  }

  /**
   * Upload a morphed instance's weights at most once per frame. A morphed geometry drawn
   * without weights renders its rest shape (zero weights), the glTF default when mesh.weights
   * is absent.
   */
  private updateMorphWeights(
    renderable: RenderData,
    geometry: GeometryCacheItem,
    frameData: FrameData,
  ): GPUBuffer {
    const { uniformKey, morphWeights } = renderable;
    if (!geometry.morphBuffer || !morphWeights) {
      return this.getNoMorphWeightsBuffer();
    }
    let buffer = this.morphWeightBuffers.get(uniformKey);
    if (!buffer) {
      buffer = this.bufferManager.createCustomBuffer(`Morph_Weights_${uniformKey}`, {
        type: BufferType.STORAGE,
        size: Math.max(16, morphWeights.byteLength),
        usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
      });
      this.morphWeightBuffers.set(uniformKey, buffer);
    }
    const frame = frameData.globalUniforms.frameCount;
    if (this.morphUploadFrames.get(uniformKey) !== frame) {
      this.device.queue.writeBuffer(buffer, 0, morphWeights);
      this.morphUploadFrames.set(uniformKey, frame);
    }
    return buffer;
  }

  /**
   * The frame's camera with an identity model, written once per frame into one buffer: the
   * MVP binding of every draw whose vertices arrive in world space (particle batches). Same
   * layout and the same jittered projection as a per-object slot.
   */
  updateWorldSpaceUniforms(frameData: FrameData): GPUBuffer {
    if (!this.worldSpaceBuffer) {
      this.worldSpaceBuffer = this.bufferManager.createCustomBuffer('MVP_Buffer_world_space', {
        type: BufferType.UNIFORM,
        size: this.MVP_BUFFER_SIZE,
        usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
      });
    }
    const frame = frameData.globalUniforms.frameCount;
    if (this.worldSpaceUploadFrame !== frame) {
      const data = this.calculateMVPUniformData(IDENTITY, IDENTITY, frameData);
      this.device.queue.writeBuffer(this.worldSpaceBuffer, 0, data.buffer);
      this.worldSpaceUploadFrame = frame;
    }
    return this.worldSpaceBuffer;
  }

  /**
   * Calculate complete MVP uniform data for one model matrix
   */
  private calculateMVPUniformData(
    modelMatrix: mat4,
    normalMatrix: mat4,
    frameData: FrameData,
    environmentEffect?: RenderEnvironmentEffect,
  ): Float32Array {
    const camera = frameData.scene.camera;
    const projectionMatrix = this.projectionFor(camera);
    const viewMatrix = camera.viewMatrix;

    // Calculate MVP matrix: Projection × View × Model
    const mvpMatrix = mat4.create();
    mat4.multiply(mvpMatrix, viewMatrix, modelMatrix);
    mat4.multiply(mvpMatrix, projectionMatrix, mvpMatrix);

    const uniformData = new Float32Array(this.MVP_BUFFER_SIZE / 4);
    let offset = 0;

    // MVP matrix (16 floats)
    uniformData.set(mvpMatrix, offset);
    offset += this.FLOATS_PER_MATRIX;

    // Model matrix (16 floats)
    uniformData.set(modelMatrix, offset);
    offset += this.FLOATS_PER_MATRIX;

    // View matrix (16 floats)
    uniformData.set(viewMatrix, offset);
    offset += this.FLOATS_PER_MATRIX;

    // Projection matrix (16 floats)
    uniformData.set(projectionMatrix, offset);
    offset += this.FLOATS_PER_MATRIX;

    // Normal matrix (16 floats)
    uniformData.set(normalMatrix, offset);
    offset += this.FLOATS_PER_MATRIX;

    // Camera position (4 floats: xyz + padding)
    uniformData[offset++] = camera.position[0];
    uniformData[offset++] = camera.position[1];
    uniformData[offset++] = camera.position[2];
    uniformData[offset++] = 0.0; // padding

    // Camera forward (4 floats: xyz + padding)
    uniformData[offset++] = camera.forward[0];
    uniformData[offset++] = camera.forward[1];
    uniformData[offset++] = camera.forward[2];
    uniformData[offset++] = 0.0; // padding

    // Camera up (4 floats: xyz + padding)
    uniformData[offset++] = camera.up[0];
    uniformData[offset++] = camera.up[1];
    uniformData[offset++] = camera.up[2];
    uniformData[offset++] = 0.0; // padding

    // Camera right (4 floats: xyz + padding)
    uniformData[offset++] = camera.right[0];
    uniformData[offset++] = camera.right[1];
    uniformData[offset++] = camera.right[2];
    uniformData[offset++] = 0.0; // padding

    // The draw's weather (4 floats) and waterline height (4 floats: x + padding); absent: dry
    if (environmentEffect) {
      uniformData[offset] = environmentEffect.rain;
      uniformData[offset + 1] = environmentEffect.wet;
      uniformData[offset + 2] = environmentEffect.wetGlobal;
      uniformData[offset + 3] = environmentEffect.snow;
      uniformData[offset + 4] = environmentEffect.waterlineY;
    }

    return uniformData;
  }

  /**
   * Clear cached buffers and bind groups for a specific draw instance
   */
  clearInstance(uniformKey: string): void {
    this.mvpBuffers.delete(uniformKey);
    this.morphWeightBuffers.delete(uniformKey);
    this.morphUploadFrames.delete(uniformKey);
    // Bind groups are keyed by draw instance, skin and morphed geometry, so one instance may
    // hold several
    const prefix = `${uniformKey}|`;
    for (const key of this.mvpBindGroups.keys()) {
      if (key.startsWith(prefix)) {
        this.mvpBindGroups.delete(key);
      }
    }
  }

  /**
   * Clear all cached buffers and bind groups
   */
  clearAll(): void {
    this.mvpBuffers.clear();
    this.mvpBindGroups.clear();
    this.jointBuffers.clear();
    this.jointUploadFrames.clear();
    this.morphWeightBuffers.clear();
    this.morphUploadFrames.clear();
  }

  /**
   * Get statistics about MVP uniform usage
   */
  getStats(): {
    bufferCount: number;
    bindGroupCount: number;
    totalMemoryUsage: number;
  } {
    return {
      bufferCount: this.mvpBuffers.size,
      bindGroupCount: this.mvpBindGroups.size,
      totalMemoryUsage: this.mvpBuffers.size * this.MVP_BUFFER_SIZE,
    };
  }
}

/**
 * What a draw's group-1 bind group depends on besides its skin (constant per draw instance):
 * the draw instance, and for a morphed primitive the geometry whose targets it binds. A pass
 * rebinds group 1 when this changes — the uniformKey alone would carry one primitive's morph
 * targets over to the next primitive of the same instance.
 */
export function mvpBindingKey(renderable: RenderData, geometry: GeometryCacheItem): string {
  return geometry.morphBuffer
    ? `${renderable.uniformKey}|${renderable.geometryId}`
    : renderable.uniformKey;
}
