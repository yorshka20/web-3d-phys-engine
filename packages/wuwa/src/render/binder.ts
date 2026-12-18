import { packParams, type ParamLayout } from '@renderer/params/layout';
import { BindGroupManager } from '@renderer/webGPU/core/BindGroupManager';
import { BufferManager } from '@renderer/webGPU/core/BufferManager';
import { Inject, ServiceTokens } from '@renderer/webGPU/core/decorators';
import { dataKey } from '@renderer/webGPU/core/drawOwnership';
import type { MaterialBinder, MaterialSource } from '@renderer/webGPU/core/MaterialBinder';
import { scoped } from '@renderer/webGPU/core/resourceGraph';
import { TextureManager, type UnitySamplerState } from '@renderer/webGPU/core/TextureManager';
import { BufferType } from '@renderer/webGPU/core/types';
import {
  WUWA_OUTLINE_TEXTURE_SLOT,
  WUWA_TEXTURE_SLOTS,
  type WuwaMaterialDescriptor,
  type WuwaTextureSlot,
} from './material/descriptor';
import { WUWA_MATERIAL_LAYOUT, WUWA_OUTLINE_LAYOUT, type WuwaParamValues } from './material/params';
import {
  WUWA_MATERIAL_BINDINGS,
  WUWA_OUTLINE_BINDINGS,
  WUWA_UNSET_TEXTURE,
  wuwaMaterialBindGroupLayout,
  wuwaOutlineBindGroupLayout,
} from './resources';

/**
 * The bind groups of the wuwa materials: the main pass's group 2 and the outline hull's. Their
 * resources live in the renderer's managers under the material's key, so the instances of a
 * character share them; the params are rewritten every frame, so a tuned value shows on the next.
 */
// A slot the preset names no sampler for (an unbound slot reading a default texture)
const WUWA_DEFAULT_SAMPLER_STATE: Readonly<UnitySamplerState> = {
  wrapU: 0,
  wrapV: 0,
  filterMode: 1,
  aniso: 1,
};

export class WuwaMaterialBinder {
  @Inject(ServiceTokens.WEBGPU_DEVICE) private accessor device!: GPUDevice;
  @Inject(ServiceTokens.BUFFER_MANAGER) private accessor bufferManager!: BufferManager;
  @Inject(ServiceTokens.BIND_GROUP_MANAGER) private accessor bindGroupManager!: BindGroupManager;
  @Inject(ServiceTokens.TEXTURE_MANAGER) private accessor textureManager!: TextureManager;
  @Inject(ServiceTokens.MATERIAL_BINDER) private accessor materialBinder!: MaterialBinder;

  private scratch = new ArrayBuffer(0);

  ensureMaterialBindGroup(source: MaterialSource): GPUBindGroup {
    const material = source.material as WuwaMaterialDescriptor;
    const materialId = dataKey(source, source.materialKey);
    const buffer = this.paramsBuffer(scoped(materialId, 'params'), WUWA_MATERIAL_LAYOUT);
    const bindGroup = this.bindGroupManager.ensureBindGroup(scoped(materialId, 'bind'), () => ({
      layout: wuwaMaterialBindGroupLayout(this.bindGroupManager),
      label: `${materialId.key}/bind`,
      entries: [
        { binding: WUWA_MATERIAL_BINDINGS.params, resource: { buffer } },
        ...(Object.keys(WUWA_TEXTURE_SLOTS) as WuwaTextureSlot[]).flatMap((slot) => [
          {
            binding: WUWA_MATERIAL_BINDINGS.textures[slot],
            resource: this.view(material, slot, WUWA_UNSET_TEXTURE[slot]),
          },
          {
            binding: WUWA_MATERIAL_BINDINGS.samplers[slot],
            resource: this.sampler(material, slot),
          },
        ]),
      ],
    }));
    this.write(buffer, WUWA_MATERIAL_LAYOUT, material.params);
    return bindGroup;
  }

  ensureOutlineBindGroup(source: MaterialSource): GPUBindGroup {
    const material = source.material as WuwaMaterialDescriptor;
    const materialId = dataKey(source, source.materialKey);
    const buffer = this.paramsBuffer(scoped(materialId, 'outlineParams'), WUWA_OUTLINE_LAYOUT);
    const bindGroup = this.bindGroupManager.ensureBindGroup(
      scoped(materialId, 'outlineBind'),
      () => ({
        layout: wuwaOutlineBindGroupLayout(this.bindGroupManager),
        label: `${materialId.key}/outlineBind`,
        entries: [
          { binding: WUWA_OUTLINE_BINDINGS.params, resource: { buffer } },
          {
            binding: WUWA_OUTLINE_BINDINGS.mainTex,
            resource: this.view(material, WUWA_OUTLINE_TEXTURE_SLOT, 'gltf_default_white'),
          },
          {
            binding: WUWA_OUTLINE_BINDINGS.sampler,
            resource: this.sampler(material, WUWA_OUTLINE_TEXTURE_SLOT),
          },
        ],
      }),
    );
    this.write(buffer, WUWA_OUTLINE_LAYOUT, material.outline?.params ?? {});
    return bindGroup;
  }

  private view(material: WuwaMaterialDescriptor, slot: string, unset: string): GPUTextureView {
    return this.textureManager.viewOf(
      this.materialBinder.resolveTexture(material.textures[slot], unset, material.srgb[slot]),
    );
  }

  private sampler(material: WuwaMaterialDescriptor, slot: string): GPUSampler {
    return this.textureManager.getUnitySampler(
      material.samplers[slot] ?? WUWA_DEFAULT_SAMPLER_STATE,
    );
  }

  private paramsBuffer(id: ReturnType<typeof scoped>, layout: ParamLayout): GPUBuffer {
    return this.bufferManager.createCustomBuffer(id, {
      type: BufferType.UNIFORM,
      size: layout.byteSize,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    });
  }

  private write(buffer: GPUBuffer, layout: ParamLayout, values: WuwaParamValues): void {
    if (this.scratch.byteLength < layout.byteSize) this.scratch = new ArrayBuffer(layout.byteSize);
    packParams(layout, values, this.scratch);
    this.device.queue.writeBuffer(buffer, 0, this.scratch, 0, layout.byteSize);
  }
}
