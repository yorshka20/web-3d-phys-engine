import { Inject, Injectable, SmartResource } from './decorators';
import { ServiceTokens } from './decorators/DIContainer';
import { storedResource, storeOf } from './decorators/resourceStore';
import { type ResourceId, type ResourceRef, persistent } from './resourceGraph';
import { WebGPUResourceManager } from './ResourceManager';
import { BindGroupDescriptor, BindGroupLayoutDescriptor, BindGroupLayoutVisibility } from './types';
import {
  MATERIAL_BIND_GROUP_LAYOUT_ENTRIES,
  MATERIAL_BIND_GROUP_LAYOUT_ID,
} from './standardMaterialLayout';
import { ResourceType } from './types/constant';

/**
 * BindGroupManager - Dedicated manager for bind groups and bind group layouts
 * Handles creation, caching, and lifecycle management of all bind group resources
 */
@Injectable(ServiceTokens.BIND_GROUP_MANAGER)
export class BindGroupManager {
  @Inject(ServiceTokens.RESOURCE_MANAGER)
  private accessor resourceManager!: WebGPUResourceManager;

  @Inject(ServiceTokens.WEBGPU_DEVICE)
  private accessor device!: GPUDevice;

  /**
   * Create bind group layout with automatic resource registration
   * @param id Layout ID
   * @param descriptor Layout descriptor
   * @returns Created bind group layout
   */
  @SmartResource(ResourceType.BIND_GROUP_LAYOUT, {
    cache: true,
  })
  createBindGroupLayout(id: ResourceId, descriptor: BindGroupLayoutDescriptor): GPUBindGroupLayout {
    return this.device.createBindGroupLayout({
      entries: descriptor.entries,
      label: descriptor.label || id.id,
    });
  }

  /**
   * Get bind group layout by ID
   * @param id Layout ID
   * @returns Bind group layout or undefined
   */
  getBindGroupLayout(id: string): GPUBindGroupLayout | undefined {
    return storedResource<GPUBindGroupLayout>(this, id);
  }

  /**
   * Safe get or create bind group layout (fast path with fallback to create)
   * @param id Layout ID
   * @param descriptor Layout descriptor (required if not found)
   * @returns Existing or newly created bind group layout
   */
  safeGetBindGroupLayout(id: string, descriptor?: BindGroupLayoutDescriptor): GPUBindGroupLayout {
    const existing = this.getBindGroupLayout(id);
    if (existing) {
      return existing;
    }

    // Slow path: create new resource if descriptor provided
    if (descriptor) {
      return this.createBindGroupLayout(persistent(id), descriptor);
    }

    throw new Error(`Bind group layout '${id}' not found and no descriptor provided for creation`);
  }

  /**
   * Create bind group with automatic resource registration. The bind group needs every
   * registered resource its entries reference (a buffer, a texture through
   * TextureManager.viewOf): releasing any of them releases the bind group too, so a bind group
   * never outlives what it binds.
   * @param id Bind group ID: `keyed(...)` to live as long as that key (resourceGraph.ts)
   * @param descriptor Bind group descriptor
   * @returns Created bind group
   */
  @SmartResource(ResourceType.BIND_GROUP, {
    cache: true,
  })
  createBindGroup(id: ResourceId, descriptor: BindGroupDescriptor): GPUBindGroup {
    const bindGroupId = id.id;
    const bindGroup = this.device.createBindGroup({
      layout: descriptor.layout,
      entries: descriptor.entries,
      label: descriptor.label || bindGroupId,
    });
    const graph = this.resourceManager.graph;
    for (const { resource } of descriptor.entries) {
      const object = 'buffer' in resource ? resource.buffer : resource;
      const needed = graph.idOf(object);
      if (needed !== undefined) graph.need(bindGroupId, needed);
    }
    return bindGroup;
  }

  /**
   * The bind group cached under `id`, or one created from `describe()` on a miss. A
   * descriptor resolves textures and creates views, and the cache keys on `id` alone, so the
   * descriptor is built only when it will be used.
   */
  ensureBindGroup(id: ResourceId, describe: () => BindGroupDescriptor): GPUBindGroup {
    return this.getBindGroup(id) ?? this.createBindGroup(id, describe());
  }

  /**
   * Get bind group by ID
   * @param id Bind group ID
   * @returns Bind group or undefined
   */
  getBindGroup(id: ResourceRef): GPUBindGroup | undefined {
    return storedResource<GPUBindGroup>(this, id);
  }

  /**
   * Safe get or create bind group (fast path with fallback to create)
   * @param id Bind group ID
   * @param descriptor Bind group descriptor (required if not found)
   * @returns Existing or newly created bind group
   */
  safeGetBindGroup(id: ResourceId, descriptor?: BindGroupDescriptor): GPUBindGroup {
    const existing = this.getBindGroup(id);
    if (existing) {
      return existing;
    }

    if (descriptor) {
      return this.createBindGroup(id, descriptor);
    }

    throw new Error(`Bind group '${id.id}' not found and no descriptor provided for creation`);
  }

  /**
   * Create standard bind group layouts for common use cases
   */
  createStandardBindGroupLayouts(): Map<string, GPUBindGroupLayout> {
    const layouts = new Map<string, GPUBindGroupLayout>();

    // Time uniforms layout
    layouts.set(
      'timeBindGroupLayout',
      this.createBindGroupLayout(persistent('timeBindGroupLayout'), {
        entries: [
          {
            binding: 0,
            visibility: BindGroupLayoutVisibility.VERTEX_FRAGMENT,
            buffer: { type: 'uniform' },
          },
        ],
        label: 'Time Bind Group Layout',
      }),
    );

    // MVP uniforms layout
    layouts.set(
      'mvpBindGroupLayout',
      this.createBindGroupLayout(persistent('mvpBindGroupLayout'), {
        entries: [
          {
            binding: 0,
            visibility: BindGroupLayoutVisibility.VERTEX_FRAGMENT,
            buffer: { type: 'uniform' },
          },
        ],
        label: 'MVP Bind Group Layout',
      }),
    );

    // Texture layout
    layouts.set(
      'textureBindGroupLayout',
      this.createBindGroupLayout(persistent('textureBindGroupLayout'), {
        entries: [
          {
            binding: 0,
            visibility: BindGroupLayoutVisibility.FRAGMENT,
            texture: { sampleType: 'float' },
          },
          {
            binding: 1,
            visibility: BindGroupLayoutVisibility.FRAGMENT,
            sampler: { type: 'filtering' },
          },
        ],
        label: 'Texture Bind Group Layout',
      }),
    );

    // Material uniforms layout
    layouts.set(
      MATERIAL_BIND_GROUP_LAYOUT_ID,
      this.createBindGroupLayout(persistent(MATERIAL_BIND_GROUP_LAYOUT_ID), {
        entries: MATERIAL_BIND_GROUP_LAYOUT_ENTRIES,
        label: 'Material Bind Group Layout',
      }),
    );

    return layouts;
  }

  /**
   * Get shader stage flags
   * @param stage Shader stage
   * @returns Stage flags
   */
  getShaderStageFlags(stage: string): BindGroupLayoutVisibility {
    switch (stage) {
      case 'vertex':
        return BindGroupLayoutVisibility.VERTEX;
      case 'fragment':
        return BindGroupLayoutVisibility.FRAGMENT;
      case 'compute':
        return BindGroupLayoutVisibility.COMPUTE;
      default:
        return BindGroupLayoutVisibility.VERTEX_FRAGMENT;
    }
  }

  /**
   * Cleanup resources
   */
  onDestroy(): void {
    storeOf(this).clear();
  }
}
