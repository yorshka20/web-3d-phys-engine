import { GLTFMaterial } from '../../assets/GltfModel';
import { RenderData } from '../../frame/types';
import {
  HGRP_DEFAULT_SAMPLER_STATE,
  HGRP_MATERIAL_PARAMS_LAYOUT,
  HGRP_SAMPLER_BINDINGS,
  HGRPMaterialDescriptor,
  type HGRPParamsLayout,
  hgrpParamsLayoutForVariant,
  hgrpPermutationEnables,
  hgrpShadowCutout,
  hgrpTextureBindings,
  HGRPUnsetTexture,
  packHGRPParams,
} from '../../material/hgrp';
import { FLOW_MATERIAL_FLOATS, type FlowMaterial, packFlowMaterial } from '../../material/flow';
import { ICON_MATERIAL_FLOATS, type IconMaterial, packIconMaterial } from '../../material/icon';
import { WebGPUMaterialDescriptor } from '../../material/types';

// The renderer's default textures (WebGPURenderer.createDefaultGLTFTextures) that stand in for
// an empty HGRP slot; a slot without `unset` falls back to white.
const HGRP_UNSET_TEXTURE_IDS: Readonly<Record<HGRPUnsetTexture, string>> = {
  white: 'gltf_default_white',
  black: 'gltf_default_black',
  bump: 'gltf_default_bump',
};
import { assetRegistry } from './AssetRegistry';
import { BindGroupManager } from './BindGroupManager';
import { BufferManager } from './BufferManager';
import { ServiceTokens } from './decorators/DIContainer';
import { Inject, Injectable } from './decorators/inject';
import {
  getOrCreateHGRPDissolveClipBindGroupLayout,
  getOrCreateHGRPOutlineDissolveBindGroupLayout,
} from './HGRPDissolveResources';
import {
  getOrCreateHGRPMaterialBindGroupLayout,
  getOrCreateHGRPOutlineBindGroupLayout,
  getOrCreateHGRPShadowCutoutBindGroupLayout,
} from './HGRPMaterialResources';
import { MaterialManager } from './MaterialManager';
import { dataKey } from './drawOwnership';
import { assetRoot, type OwnedKey, ownedKey, persistent, scoped } from './resourceGraph';
import { WebGPUResourceManager } from './ResourceManager';
import { packShaderParams, shaderParamsLayout } from './shaders/params';
import { ShaderManager } from './shaders/ShaderManager';
import { createEmptyShaderParamsBuffer } from './standardMaterialLayout';
import { TextureManager } from './TextureManager';
import { isCompressedTexture } from '../../assets/ktx2/types';
import { isRawTexture } from '../../assets/rawTexture';
import { BufferType } from './types';

// Bind groups shared by every draw with the same materialKey. Slot semantics follow the
// material family: regular = group2 textures + group3 material, glTF = group2 PBR material,
// PMX = group2 material + group3 animation.
export interface MaterialBindings {
  group2?: GPUBindGroup;
  group3?: GPUBindGroup;
}

// What material resolution reads off a draw: the material and its identity key. A mesh
// RenderData and a ParticleBatch both carry it.
// What a material's bindings are built from: the material, its key, and the draw's owners its
// resources go with (drawOwnership.ts). A source without owners (a library effect's particle
// batch) leaves them to the renderer.
const FLOW_MATERIAL_LAYOUT_ID = 'flowMaterialBindGroupLayout';
const ICON_MATERIAL_LAYOUT_ID = 'iconMaterialBindGroupLayout';

export type MaterialSource = Pick<RenderData, 'material' | 'materialKey'> &
  Partial<Pick<RenderData, 'entityId' | 'assetId'>>;

/**
 * Material Binder
 *
 * Resolves the material-tier bind groups for a renderable, cached by RenderData.materialKey
 * (see docs/renderer-frame-contract.md). Handles the regular and GLTF material families; PMX
 * materials come pre-built from PMXMaterialProcessor and are assembled by the draw executor.
 */
@Injectable(ServiceTokens.MATERIAL_BINDER)
export class MaterialBinder {
  @Inject(ServiceTokens.WEBGPU_DEVICE)
  private accessor device!: GPUDevice;

  @Inject(ServiceTokens.BUFFER_MANAGER)
  private accessor bufferManager!: BufferManager;

  @Inject(ServiceTokens.BIND_GROUP_MANAGER)
  private accessor bindGroupManager!: BindGroupManager;

  @Inject(ServiceTokens.TEXTURE_MANAGER)
  private accessor textureManager!: TextureManager;

  @Inject(ServiceTokens.MATERIAL_MANAGER)
  private accessor materialManager!: MaterialManager;

  @Inject(ServiceTokens.RESOURCE_MANAGER)
  private accessor resourceManager!: WebGPUResourceManager;

  @Inject(ServiceTokens.SHADER_MANAGER)
  private accessor shaderManager!: ShaderManager;

  // Every material's params are packed here in turn; writeBuffer copies them out at once
  private paramsScratch = new Float32Array(0);
  private readonly flowScratch = new Float32Array(FLOW_MATERIAL_FLOATS);
  private readonly iconScratch = new Float32Array(ICON_MATERIAL_FLOATS);

  /**
   * Resolve the material bind groups for a non-PMX renderable (once per materialKey per frame).
   * Everything a material creates is created under its materialKey (resourceGraph.ts), so it
   * lives exactly as long as whoever the frame says holds that key.
   */
  ensureMaterialBindings(renderable: MaterialSource): MaterialBindings {
    if (renderable.material.materialType === 'gltf') {
      return { group2: this.ensureGLTFMaterialBindGroup(renderable) };
    }
    if (renderable.material.materialType === 'hgrp') {
      return { group2: this.ensureHGRPMaterialBindGroup(renderable) };
    }
    return {
      group2: this.ensureTextureBindGroup(renderable),
      group3: this.ensureRegularMaterialBindGroup(renderable) ?? undefined,
    };
  }

  /**
   * Get or create the HGRP material bind group (group 2) and write its preset-driven params.
   * Entries, uniform size and packing all derive from the material contract (material/hgrp —
   * the same source the pipeline layout and the generated WGSL come from). The bind group
   * holds the slots of the material's permutation, so its cache id carries the permutation's
   * shader id: the calibration GUI can re-resolve a material to another permutation at run
   * time, and the old bind group's layout would then no longer match the pipeline. The
   * uniform buffer stays keyed by materialKey alone — the struct is shared by every
   * permutation, and the outline pass reads the same buffer. Texture slots resolve through
   * the same registry chain as glTF textures; ramps/LUTs bind a clamp sampler because they
   * are lookup strips, not tiling images. The white fallback only ever fills an ungated slot
   * (_BaseMap on the default-fill materials, the VFX layers): an enabled subsystem has every
   * texture it samples by construction (hgrpResolvePermutation).
   */
  private ensureHGRPMaterialBindGroup(renderable: MaterialSource): GPUBindGroup {
    const material = renderable.material as HGRPMaterialDescriptor;
    const layout = getOrCreateHGRPMaterialBindGroupLayout(
      this.bindGroupManager,
      material.permutation,
    );
    const materialId = dataKey(renderable, renderable.materialKey);
    const bindGroupId = scoped(materialId, `bind@${material.customShaderId}`);

    const paramsLayout = hgrpParamsLayoutForVariant(material.variant);
    const materialBuffer = this.bufferManager.createCustomBuffer(scoped(materialId, 'params'), {
      type: BufferType.UNIFORM,
      size: paramsLayout.byteSize,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    });

    const bindGroup = this.bindGroupManager.ensureBindGroup(bindGroupId, () => {
      const textureEntries: GPUBindGroupEntry[] = hgrpTextureBindings(material.permutation).flatMap(
        ({ binding, slot, srgb, unset, sampler }): GPUBindGroupEntry[] => {
          const texture = this.resolveTexture(
            material.textures[slot],
            HGRP_UNSET_TEXTURE_IDS[unset ?? 'white'],
            srgb,
          );
          const view = { binding, resource: this.textureManager.viewOf(texture) };
          if (!sampler) return [view];
          const state = material.samplers[slot] ?? HGRP_DEFAULT_SAMPLER_STATE;
          return [
            view,
            { binding: sampler.binding, resource: this.textureManager.getUnitySampler(state) },
          ];
        },
      );
      return {
        layout,
        entries: [
          { binding: 0, resource: { buffer: materialBuffer } },
          ...textureEntries,
          {
            binding: HGRP_SAMPLER_BINDINGS.base,
            resource: this.textureManager.getSampler('linear'),
          },
          {
            binding: HGRP_SAMPLER_BINDINGS.ramp,
            resource: this.textureManager.getSampler('clamp'),
          },
        ],
        label: bindGroupId.id,
      };
    });

    this.writeHGRPParams(materialBuffer, paramsLayout, material);

    return bindGroup;
  }

  private writeHGRPParams(
    buffer: GPUBuffer,
    layout: HGRPParamsLayout,
    material: HGRPMaterialDescriptor,
  ): void {
    const floats = layout.byteSize / 4;
    if (this.paramsScratch.length < floats) this.paramsScratch = new Float32Array(floats);
    packHGRPParams(layout, material, this.paramsScratch);
    this.device.queue.writeBuffer(buffer, 0, this.paramsScratch, 0, floats);
  }

  /**
   * Get or create the outline bind group (group 2 of the outline pipeline) for an HGRP
   * material: the same uniform buffer as the variant bind group (created above, cached by
   * label) plus the base map that drives the outline color. A dissolving material's hull also
   * binds the dissolve noise (HGRPDissolveResources.ts).
   */
  ensureHGRPOutlineBindGroup(renderable: MaterialSource): GPUBindGroup {
    const material = renderable.material as HGRPMaterialDescriptor;
    const dissolve = hgrpPermutationEnables(material.permutation, 'characterDissolve');
    const layout = dissolve
      ? getOrCreateHGRPOutlineDissolveBindGroupLayout(this.bindGroupManager)
      : getOrCreateHGRPOutlineBindGroupLayout(this.bindGroupManager);
    const materialId = dataKey(renderable, renderable.materialKey);
    const bindGroupId = scoped(materialId, dissolve ? 'outline_dissolve' : 'outline');

    const materialBuffer = this.bufferManager.createCustomBuffer(scoped(materialId, 'params'), {
      type: BufferType.UNIFORM,
      size: HGRP_MATERIAL_PARAMS_LAYOUT.byteSize,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    });
    return this.bindGroupManager.ensureBindGroup(bindGroupId, () => {
      const baseMap = this.resolveTexture(material.textures._BaseMap, 'gltf_default_white', true);
      // Width mask (ST): white = full stroke, so the default-white fallback is a no-op
      const outlineMask = this.resolveTexture(material.textures._OutlineMask, 'gltf_default_white');

      const entries: GPUBindGroupEntry[] = [
        { binding: 0, resource: { buffer: materialBuffer } },
        { binding: 1, resource: this.textureManager.viewOf(baseMap) },
        { binding: 2, resource: this.textureManager.getSampler('linear') },
        { binding: 3, resource: this.textureManager.viewOf(outlineMask) },
      ];
      if (dissolve) {
        entries.push({
          binding: 4,
          resource: this.textureManager.viewOf(this.resolveDissolveTexture(material)),
        });
      }
      return { layout, entries, label: bindGroupId.id };
    });
  }

  /**
   * Get or create the dissolve clip bind group (group 3 of the depth prepass's and the shadow
   * caster's dissolve pipelines) of a material whose permutation carries the character
   * dissolve: its uniform buffer and dissolve noise. Those passes run before the color pass
   * writes the frame's uniform, so the uniform is packed and written here too — a dissolve's
   * params change every frame, and a stale buffer would cut the shadow a frame behind.
   */
  ensureHGRPDissolveClipBindGroup(renderable: MaterialSource): GPUBindGroup {
    const material = renderable.material as HGRPMaterialDescriptor;
    const materialId = dataKey(renderable, renderable.materialKey);
    const materialBuffer = this.bufferManager.createCustomBuffer(scoped(materialId, 'params'), {
      type: BufferType.UNIFORM,
      size: HGRP_MATERIAL_PARAMS_LAYOUT.byteSize,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    });
    const bindGroupId = scoped(materialId, 'dissolve_clip');
    const bindGroup = this.bindGroupManager.ensureBindGroup(bindGroupId, () => ({
      layout: getOrCreateHGRPDissolveClipBindGroupLayout(this.bindGroupManager),
      entries: [
        { binding: 0, resource: { buffer: materialBuffer } },
        {
          binding: 1,
          resource: this.textureManager.viewOf(this.resolveDissolveTexture(material)),
        },
        { binding: 2, resource: this.textureManager.getSampler('linear') },
      ],
      label: bindGroupId.id,
    }));
    this.writeHGRPParams(materialBuffer, HGRP_MATERIAL_PARAMS_LAYOUT, material);
    return bindGroup;
  }

  private resolveDissolveTexture(material: HGRPMaterialDescriptor): GPUTexture {
    const slot = hgrpTextureBindings(material.permutation).find(
      (binding) => binding.slot === '_DissolveTex',
    );
    if (!slot) {
      throw new Error(`HGRP ${material.materialName}: no dissolve slot in its permutation`);
    }
    return this.resolveTexture(
      material.textures[slot.slot],
      HGRP_UNSET_TEXTURE_IDS[slot.unset ?? 'white'],
      slot.srgb,
    );
  }

  /**
   * Get or create the cutout bind group (group 2 of the character shadow pass's cutout
   * pipeline) for an alpha-tested HGRP material, and write its uniform — every frame, so a
   * threshold dialled in the calibration GUI reaches the shadow on the next frame as it reaches
   * the surface. The cache id carries the cutout slot, which a permutation change can switch.
   */
  ensureHGRPShadowCutoutBindGroup(renderable: MaterialSource): GPUBindGroup {
    const material = renderable.material as HGRPMaterialDescriptor;
    const cutout = hgrpShadowCutout(material);
    const materialId = dataKey(renderable, renderable.materialKey);
    const buffer = this.bufferManager.createCustomBuffer(scoped(materialId, 'shadow_cutout'), {
      type: BufferType.UNIFORM,
      size: 32,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    });
    const bindGroupId = scoped(materialId, `shadow_cutout@${cutout.slot}`);
    const bindGroup = this.bindGroupManager.ensureBindGroup(bindGroupId, () => {
      const texture = this.resolveTexture(
        material.textures[cutout.slot],
        'gltf_default_white',
        cutout.srgb,
      );
      return {
        layout: getOrCreateHGRPShadowCutoutBindGroupLayout(this.bindGroupManager),
        entries: [
          { binding: 0, resource: { buffer } },
          { binding: 1, resource: this.textureManager.viewOf(texture) },
          { binding: 2, resource: this.textureManager.getSampler('linear') },
        ],
        label: bindGroupId.id,
      };
    });
    this.device.queue.writeBuffer(
      buffer,
      0,
      new Float32Array([
        ...cutout.st,
        cutout.threshold,
        cutout.baseAlpha,
        cutout.uvSet,
        cutout.mipBias,
      ]),
    );
    return bindGroup;
  }

  /**
   * Get or create the GLTF PBR material bind group (group 2) and write its factor data
   */
  /**
   * Group 2 of a flow material (materials/FlowInstanced.wgsl): its uniforms, rewritten on every
   * resolve, and its three textures with a clamping and a repeating sampler.
   */
  ensureFlowMaterialBindGroup(
    source: Omit<MaterialSource, 'material'> & { material: FlowMaterial },
  ): GPUBindGroup {
    const { material } = source;
    const materialId = dataKey(source, source.materialKey);
    const buffer = this.bufferManager.createCustomBuffer(scoped(materialId, 'params'), {
      type: BufferType.UNIFORM,
      size: FLOW_MATERIAL_FLOATS * 4,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    });
    this.device.queue.writeBuffer(buffer, 0, packFlowMaterial(material, this.flowScratch));
    return this.bindGroupManager.ensureBindGroup(scoped(materialId, 'bind'), () => {
      const view = (id: string | undefined, fallback: string) =>
        this.textureManager.viewOf(this.resolveTexture(id, fallback, true));
      return {
        layout: this.flowMaterialLayout(),
        entries: [
          { binding: 0, resource: { buffer } },
          { binding: 1, resource: view(material.bodyTexture, 'gltf_default_white') },
          { binding: 2, resource: view(material.sweep.texture, 'gltf_default_black') },
          { binding: 3, resource: view(material.arrows.texture, 'gltf_default_black') },
          { binding: 4, resource: this.textureManager.getSampler('clamp') },
          { binding: 5, resource: this.textureManager.getSampler('linear') },
        ],
        label: `${materialId.key}/bind`,
      };
    });
  }

  flowMaterialLayout(): GPUBindGroupLayout {
    const fragment = GPUShaderStage.FRAGMENT;
    return this.bindGroupManager.safeGetBindGroupLayout(FLOW_MATERIAL_LAYOUT_ID, {
      entries: [
        { binding: 0, visibility: fragment, buffer: { type: 'uniform' } },
        ...[1, 2, 3].map((binding) => ({
          binding,
          visibility: fragment,
          texture: { sampleType: 'float' as const },
        })),
        { binding: 4, visibility: fragment, sampler: { type: 'filtering' } },
        { binding: 5, visibility: fragment, sampler: { type: 'filtering' } },
      ],
      label: 'Flow Material Bind Group Layout',
    });
  }

  /** Group 2 of an icon material (materials/IconInstanced.wgsl): its uniforms alone. */
  ensureIconMaterialBindGroup(
    source: Omit<MaterialSource, 'material'> & { material: IconMaterial },
  ): GPUBindGroup {
    const materialId = dataKey(source, source.materialKey);
    const buffer = this.bufferManager.createCustomBuffer(scoped(materialId, 'params'), {
      type: BufferType.UNIFORM,
      size: ICON_MATERIAL_FLOATS * 4,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    });
    this.device.queue.writeBuffer(buffer, 0, packIconMaterial(source.material, this.iconScratch));
    return this.bindGroupManager.ensureBindGroup(scoped(materialId, 'bind'), () => ({
      layout: this.iconMaterialLayout(),
      entries: [{ binding: 0, resource: { buffer } }],
      label: `${materialId.key}/bind`,
    }));
  }

  iconMaterialLayout(): GPUBindGroupLayout {
    return this.bindGroupManager.safeGetBindGroupLayout(ICON_MATERIAL_LAYOUT_ID, {
      entries: [
        {
          binding: 0,
          visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT,
          buffer: { type: 'uniform' },
        },
      ],
      label: 'Icon Material Bind Group Layout',
    });
  }

  private ensureGLTFMaterialBindGroup(renderable: MaterialSource): GPUBindGroup {
    // Get GLTF PBR material bind group layout
    const gltfMaterialLayout = this.bindGroupManager.getBindGroupLayout(
      'gltfPbrMaterialBindGroupLayout',
    );
    if (!gltfMaterialLayout) {
      throw new Error('GLTF PBR material bind group layout not found');
    }

    // Create GLTF material bind group with PBR data and textures, cached by material identity
    const materialId = dataKey(renderable, renderable.materialKey);

    // Create material uniform buffer for GLTF PBR material
    const materialBuffer = this.bufferManager.createCustomBuffer(scoped(materialId, 'params'), {
      type: BufferType.UNIFORM,
      size: 64, // Size for GLTFPBRMaterial struct
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    });

    // Get GLTF material from renderable
    const gltfMaterial = renderable.material as GLTFMaterial;

    const gltfMaterialBindGroup = this.bindGroupManager.ensureBindGroup(
      scoped(materialId, 'bind'),
      () => {
        // Get textures from material properties, fallback to defaults if not found
        // Color-space classification per glTF 2.0: baseColor/emissive are sRGB, the rest are data
        const baseColorTexture = this.resolveTexture(
          gltfMaterial.baseColorTexture,
          'gltf_default_white',
          true,
        );
        const metallicRoughnessTexture = this.resolveTexture(
          gltfMaterial.metallicRoughnessTexture,
          'gltf_default_metallic_roughness',
        );
        const normalTexture = this.resolveTexture(
          gltfMaterial.normalTexture,
          'gltf_default_normal',
        );
        const occlusionTexture = this.resolveTexture(
          gltfMaterial.occlusionTexture,
          'gltf_default_occlusion',
        );
        const emissiveTexture = this.resolveTexture(
          gltfMaterial.emissiveTexture,
          'gltf_default_emissive',
          true,
        );

        const gltfSampler = this.textureManager.getSampler('linear');

        if (
          !baseColorTexture ||
          !metallicRoughnessTexture ||
          !normalTexture ||
          !occlusionTexture ||
          !emissiveTexture ||
          !gltfSampler
        ) {
          throw new Error('GLTF textures or samplers not found');
        }

        // Create GLTF material bind group
        return {
          layout: gltfMaterialLayout,
          entries: [
            // Material uniforms (binding 0)
            { binding: 0, resource: { buffer: materialBuffer } },
            // Base color texture (binding 1)
            { binding: 1, resource: this.textureManager.viewOf(baseColorTexture) },
            // Base color sampler (binding 2)
            { binding: 2, resource: gltfSampler },
            // Metallic roughness texture (binding 3)
            { binding: 3, resource: this.textureManager.viewOf(metallicRoughnessTexture) },
            // Metallic roughness sampler (binding 4)
            { binding: 4, resource: gltfSampler },
            // Normal texture (binding 5)
            { binding: 5, resource: this.textureManager.viewOf(normalTexture) },
            // Normal sampler (binding 6)
            { binding: 6, resource: gltfSampler },
            // Occlusion texture (binding 7)
            { binding: 7, resource: this.textureManager.viewOf(occlusionTexture) },
            // Occlusion sampler (binding 8)
            { binding: 8, resource: gltfSampler },
            // Emissive texture (binding 9)
            { binding: 9, resource: this.textureManager.viewOf(emissiveTexture) },
            // Emissive sampler (binding 10)
            { binding: 10, resource: gltfSampler },
          ],
          label: `${materialId.key}/bind`,
        };
      },
    );

    // Update material buffer with GLTF PBR material data from renderable
    const materialData = new Float32Array(16); // 16 floats for GLTFPBRMaterial
    let offset = 0;

    // base_color_factor (4 floats) - with fallback to default values
    const baseColorFactor = gltfMaterial.baseColorFactor || [1.0, 1.0, 1.0, 1.0];
    materialData[offset++] = baseColorFactor[0];
    materialData[offset++] = baseColorFactor[1];
    materialData[offset++] = baseColorFactor[2];
    materialData[offset++] = baseColorFactor[3];

    // metallic_factor (1 float) - with fallback to default
    materialData[offset++] = gltfMaterial.metallicFactor ?? 0.0;

    // roughness_factor (1 float) - with fallback to default
    materialData[offset++] = gltfMaterial.roughnessFactor ?? 0.5;

    // normal_scale (1 float) - with fallback to default
    materialData[offset++] = gltfMaterial.normalScale ?? 1.0;

    // occlusion_strength (1 float) - with fallback to default
    materialData[offset++] = gltfMaterial.occlusionStrength ?? 1.0;

    // emissive_factor (3 floats) - with fallback to default values
    const emissiveFactor = gltfMaterial.emissiveFactor || [0.0, 0.0, 0.0];
    materialData[offset++] = emissiveFactor[0];
    materialData[offset++] = emissiveFactor[1];
    materialData[offset++] = emissiveFactor[2];

    // alpha_cutoff (1 float) - with fallback to default
    materialData[offset++] = gltfMaterial.alphaCutoff ?? 0.5;

    // padding (4 floats to align to 16-byte boundary)
    materialData[offset++] = 0.0;
    materialData[offset++] = 0.0;
    materialData[offset++] = 0.0;
    materialData[offset++] = 0.0;

    // Write material data to buffer
    this.device.queue.writeBuffer(materialBuffer, 0, materialData);

    return gltfMaterialBindGroup;
  }

  /**
   * Helper method to get GLTF texture with fallback to default. `srgb` marks COLOR content:
   * the texture is created as rgba8unorm-srgb so sampling decodes to linear light (alpha is
   * never decoded — density/mask alphas keep their raw values). Data textures (normals,
   * masks, ramps) stay raw. The GPU texture is cached by id and the first creation fixes the
   * format, so one image must not be used in both roles.
   *
   * The GPU copy of a registered texture is created under the texture's asset root: it lives
   * as long as the decoded image does in the AssetRegistry, and goes when that is evicted.
   */
  resolveTexture(
    textureId: string | undefined,
    defaultTextureId: string,
    srgb = false,
  ): GPUTexture {
    const format: GPUTextureFormat = srgb ? 'rgba8unorm-srgb' : 'rgba8unorm';
    if (textureId) {
      // A GPU texture's format is fixed when it is created, and the exported materials do assign
      // one image to a color slot on one material and a data slot on another (Typhoea's
      // cloth_06 _E map). So the GPU cache id carries the role while the decoded ImageBitmap in
      // the AssetRegistry stays shared: one upload per role, each sampled as its slot means it.
      const gpuId = scoped(ownedKey(assetRoot(textureId)), srgb ? 'srgb' : 'raw');
      const cached = this.textureManager.getTexture(gpuId);
      if (cached) {
        return cached;
      }

      const textureData = assetRegistry.getAssetDescriptor(textureId)?.rawData;
      if (textureData && isCompressedTexture(textureData)) {
        return this.textureManager.createCompressedTexture(gpuId, textureData, srgb);
      }
      if (textureData && isRawTexture(textureData)) {
        return this.textureManager.createRawTexture(gpuId, textureData);
      }
      if (textureData instanceof ImageBitmap) {
        return this.textureManager.createTexture(gpuId, {
          id: gpuId.id,
          width: textureData.width,
          height: textureData.height,
          format,
          usage:
            GPUTextureUsage.TEXTURE_BINDING |
            GPUTextureUsage.COPY_DST |
            GPUTextureUsage.RENDER_ATTACHMENT,
          initialData: textureData,
        });
      }

      console.warn(
        `Texture ${textureId} not found in AssetRegistry or TextureManager, using default ${defaultTextureId}`,
      );
    }

    const defaultTexture = this.textureManager.getTexture(defaultTextureId);
    if (!defaultTexture) {
      throw new Error(`Default texture ${defaultTextureId} not found`);
    }

    return defaultTexture;
  }

  /**
   * Get or create the texture bind group (group 2) for a regular material
   */
  private ensureTextureBindGroup(renderable: MaterialSource): GPUBindGroup {
    const regularMaterial = renderable.material as WebGPUMaterialDescriptor;
    const textureId = regularMaterial.albedoTextureId || regularMaterial.albedoTexture;

    // Create texture bind group
    const bindGroupId = textureId
      ? scoped(ownedKey(assetRoot(textureId)), 'textureBindGroup')
      : persistent('default_textureBindGroup');
    return this.bindGroupManager.ensureBindGroup(bindGroupId, () => {
      // Always provide a texture bind group for regular materials, even if no specific texture.
      // A named texture is any image registered with the AssetRegistry, uploaded on first use.
      const texture = this.resolveTexture(textureId, 'default_white_texture');

      // Get sampler and bind group layout
      const sampler = this.textureManager.getSampler('linear');
      const textureBindGroupLayout =
        this.bindGroupManager.getBindGroupLayout('textureBindGroupLayout');
      if (!textureBindGroupLayout) {
        throw new Error('Texture bind group layout not found');
      }
      return {
        layout: textureBindGroupLayout,
        entries: [
          { binding: 0, resource: this.textureManager.viewOf(texture) },
          { binding: 1, resource: sampler },
        ],
        label: typeof bindGroupId === 'string' ? bindGroupId : bindGroupId.id,
      };
    });
  }

  /**
   * Get or create the material bind group (group 3) for a regular material
   */
  private ensureRegularMaterialBindGroup(renderable: MaterialSource): GPUBindGroup | null {
    const regularMaterial = renderable.material as WebGPUMaterialDescriptor;

    // Regular material handling - always provide a material bind group
    if (!regularMaterial.albedo) {
      // Use default material bind group
      const materialBindGroup = this.resourceManager.getBindGroupResource('materialBindGroup');
      return materialBindGroup ? materialBindGroup.bindGroup : null;
    }

    const materialBindGroupLayout =
      this.bindGroupManager.getBindGroupLayout('materialBindGroupLayout');
    if (!materialBindGroupLayout) {
      throw new Error('Material bind group layout not found');
    }

    // Create or get material bind group using the material identity computed at extract time
    return (
      this.materialManager.createMaterialBindGroup(
        dataKey(renderable, renderable.materialKey),
        regularMaterial,
        materialBindGroupLayout,
        this.ensureShaderParamsBuffer(dataKey(renderable, renderable.materialKey), regularMaterial),
      ) ?? null
    );
  }

  /**
   * The params block of group 3, packed from the shader module's `runtimeParams` declaration
   * with the material's `shaderParams` on top. Written on every resolve — once per materialKey
   * per frame — so editing a material's params takes effect on the next frame; the buffer
   * itself is cached by label, so nothing is reallocated.
   */
  private ensureShaderParamsBuffer(
    materialKey: OwnedKey,
    material: WebGPUMaterialDescriptor,
  ): GPUBuffer {
    const declared = this.shaderManager.getRuntimeParams(material.customShaderId);
    if (!declared) {
      return createEmptyShaderParamsBuffer(this.bufferManager);
    }

    const layout = shaderParamsLayout(declared);
    const buffer = this.bufferManager.createCustomBuffer(scoped(materialKey, 'shader_params'), {
      type: BufferType.UNIFORM,
      size: layout.byteSize,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    });
    this.device.queue.writeBuffer(
      buffer,
      0,
      packShaderParams(layout, declared, material.shaderParams),
    );

    return buffer;
  }
}
