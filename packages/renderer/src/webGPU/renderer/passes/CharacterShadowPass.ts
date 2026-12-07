import { FrameData, RenderData } from '@renderer/frame/types';
import {
  HGRPMaterialDescriptor,
  hgrpCastsCharacterShadow,
  hgrpPermutationEnables,
} from '@renderer/material/hgrp';
import { mat4, vec3 } from 'gl-matrix';

import { BindGroupManager } from '../../core/BindGroupManager';
import { Inject, ServiceTokens } from '../../core/decorators';
import { GeometryManager } from '../../core/GeometryManager';
import {
  getOrCreateEmptyBindGroup,
  getOrCreateEmptyBindGroupLayout,
  getOrCreateHGRPDissolveClipBindGroupLayout,
  HGRP_DISSOLVE_CLIP_GROUP,
} from '../../core/HGRPDissolveResources';
import { hgrpDissolveClipWgsl } from '../../core/shaders/dissolveClip';
import { getOrCreateHGRPShadowCutoutBindGroupLayout } from '../../core/HGRPMaterialResources';
import { MaterialBinder } from '../../core/MaterialBinder';
import { MVPUniformManager, mvpBindingKey } from '../../core/MVPUniformManager';
import {
  RenderPipelineCache,
  RenderPipelineRequest,
} from '../../core/pipeline/RenderPipelineCache';
import { createGltfVertexBufferLayout } from '../../core/pipeline/vertexLayouts';
import gltfMorphingShader from '../../core/shaders/core/gltf_morphing.wgsl';
import gltfSkinningShader from '../../core/shaders/core/gltf_skinning.wgsl';
import characterShadowShader from '../../core/shaders/passes/character_shadow.wgsl';
import { BufferType } from '../../core/types';
import { BufferManager } from '../../core/BufferManager';
import { sceneSettings } from '../sceneSettings';
import { GPUPassTimer } from '../../core/GPUPassTimer';
import { persistent } from '../../core/resourceGraph';
import { drawGeometryId } from '../../core/drawOwnership';

/**
 * Character self-shadow pass
 *
 * Renders the HGRP characters depth-only from the key light into a square shadow map, which the
 * shading samples as its occlusion term. This is part of the shading model, not an addition: its
 * skin and cloth shading multiply the lighting ceiling by `_ScreenSpaceShadowMask.y`
 * (hgrp-shading-model §1.5 / §2), and with that term at 1 a character has no hair
 * shadow on the face and no sleeve shadow on the arm. The captured frame also has
 * `_CharacterParams1.z = 1`, which turns the DIRECTIONAL shadow off for characters — so a
 * character's shadows are its own, and this pass covers only the characters.
 *
 * The volume is the bounding sphere of the shadow-casting HGRP draws, so it is stable as they
 * move (a tight box fit swims). Bind-pose geometry bounds are what the frame carries, so a
 * posed limb can reach outside them; the sphere is padded for that.
 */
export interface CharacterShadowTargets {
  getShadowView(): GPUTextureView;
  getShadowMapSize(): number;
  getShadowFormat(): GPUTextureFormat;
}

// Pad on the geometry bounds, as a fraction of the radius: the bounds are the bind pose's, and
// an arm raised over the head reaches past them.
const POSE_PADDING = 1.25;

export class CharacterShadowPass {
  // One pipeline per (cutout, dissolve) combination a caster asks for
  private readonly pipelines = new RenderPipelineCache(() => this.device);
  private shaderModule?: GPUShaderModule;
  private cameraBindGroup?: GPUBindGroup;
  // This frame's cutout bind group per alpha-tested material, resolved in prepare
  private readonly cutoutBindings = new Map<string, GPUBindGroup>();
  // This frame's dissolve clip bind group per dissolving material, resolved in prepare
  private readonly dissolveBindings = new Map<string, GPUBindGroup>();

  // The light's view-projection for this frame, which the shading needs to look the map up;
  // identity and `valid` false when nothing casts.
  readonly lightViewProj = mat4.create();
  private valid = false;
  // Half the volume's depth range in world units — the scale a world-space bias converts through
  private radius = 1;

  @Inject(ServiceTokens.WEBGPU_DEVICE) private accessor device!: GPUDevice;
  @Inject(ServiceTokens.GPU_PASS_TIMER) private accessor gpuPassTimer!: GPUPassTimer;
  @Inject(ServiceTokens.BIND_GROUP_MANAGER) private accessor bindGroupManager!: BindGroupManager;
  @Inject(ServiceTokens.MVP_UNIFORM_MANAGER) private accessor mvpUniformManager!: MVPUniformManager;
  @Inject(ServiceTokens.GEOMETRY_MANAGER) private accessor geometryManager!: GeometryManager;
  @Inject(ServiceTokens.BUFFER_MANAGER) private accessor bufferManager!: BufferManager;
  @Inject(ServiceTokens.MATERIAL_BINDER) private accessor materialBinder!: MaterialBinder;

  constructor(private readonly targets: CharacterShadowTargets) {}

  // (texel size in uv, unused, strength, valid) and (normal offset, offset toward the light,
  // 0, 0) in world units — the two rows the SceneLighting uniform carries for the shading's
  // lookup (lighting/hgrp_shadow.wgsl scales both offsets by its slope term).
  shadowParams(): [number, number, number, number] {
    const size = this.targets.getShadowMapSize();
    return [1 / size, 0, sceneSettings.shadow.strength, this.valid ? 1 : 0];
  }

  lookupOffsets(): [number, number] {
    // The normal offset is one texel's world size times the knob, so it scales with how
    // coarse the map is here; the light offset converts the knob from the volume's normalized
    // depth (its full range is 2 x radius) to world units.
    const depthRange = 2 * this.radius;
    return [
      (sceneSettings.shadow.normalBias * depthRange) / this.targets.getShadowMapSize(),
      sceneSettings.shadow.depthBias * depthRange,
    ];
  }

  /**
   * What the pass needs to cast these renderables, built ahead of the frame that first draws
   * them: their geometry and bindings, and the pipelines compiled off the frame.
   */
  async preload(frameData: FrameData): Promise<void> {
    const compiling: Promise<unknown>[] = [];
    for (const renderable of this.casters(frameData)) {
      const cutout = isCutout(renderable);
      const dissolve = isDissolving(renderable);
      compiling.push(this.pipelines.compile(this.pipelineRequest(cutout, dissolve)));
      this.geometryManager.createGeometryFromData(drawGeometryId(renderable), {
        geometryData: renderable.geometryData,
      });
      if (cutout) await this.materialBinder.ensureHGRPShadowCutoutBindGroup(renderable);
      if (dissolve) await this.materialBinder.ensureHGRPDissolveClipBindGroup(renderable);
    }
    await Promise.all(compiling);
  }

  /**
   * Fits the light volume to this frame's casters, writes the light camera and resolves the
   * alpha-tested casters' cutout bindings. Runs before the SceneLighting uniform is packed,
   * because that uniform carries the matrix the shading reads.
   */
  async prepare(frameData: FrameData): Promise<void> {
    this.valid = false;
    this.cutoutBindings.clear();
    this.dissolveBindings.clear();
    if (!sceneSettings.shadow.enabled) {
      return;
    }
    const casters = this.casters(frameData);
    if (casters.length === 0) {
      return;
    }

    const min = vec3.fromValues(Infinity, Infinity, Infinity);
    const max = vec3.fromValues(-Infinity, -Infinity, -Infinity);
    const corner = vec3.create();
    for (const renderable of casters) {
      const bounds = renderable.geometryData.bounds;
      for (let i = 0; i < 8; i++) {
        vec3.set(
          corner,
          i & 1 ? bounds.max[0] : bounds.min[0],
          i & 2 ? bounds.max[1] : bounds.min[1],
          i & 4 ? bounds.max[2] : bounds.min[2],
        );
        vec3.transformMat4(corner, corner, renderable.worldMatrix);
        vec3.min(min, min, corner);
        vec3.max(max, max, corner);
      }
    }

    const center = vec3.create();
    vec3.add(center, min, max);
    vec3.scale(center, center, 0.5);
    const extent = vec3.create();
    vec3.sub(extent, max, min);
    this.radius = Math.max(vec3.length(extent) * 0.5 * POSE_PADDING, 1e-3);

    // Look at the volume from the light. `up` is the world up unless the light is vertical.
    const direction = vec3.normalize(vec3.create(), sceneSettings.lightDirection);
    const eye = vec3.scaleAndAdd(vec3.create(), center, direction, this.radius);
    const up: vec3 = Math.abs(direction[1]) > 0.99 ? [0, 0, 1] : [0, 1, 0];
    const view = mat4.lookAt(mat4.create(), eye, center, up);
    // Zero-to-one depth, as WebGPU clips it; the shading's lookup assumes that range.
    const projection = mat4.orthoZO(
      mat4.create(),
      -this.radius,
      this.radius,
      -this.radius,
      this.radius,
      0,
      2 * this.radius,
    );
    mat4.multiply(this.lightViewProj, projection, view);
    this.valid = true;

    this.device.queue.writeBuffer(this.cameraBuffer(), 0, new Float32Array(this.lightViewProj));

    for (const renderable of casters) {
      if (isCutout(renderable) && !this.cutoutBindings.has(renderable.materialKey)) {
        this.cutoutBindings.set(
          renderable.materialKey,
          await this.materialBinder.ensureHGRPShadowCutoutBindGroup(renderable),
        );
      }
      if (isDissolving(renderable) && !this.dissolveBindings.has(renderable.materialKey)) {
        this.dissolveBindings.set(
          renderable.materialKey,
          await this.materialBinder.ensureHGRPDissolveClipBindGroup(renderable),
        );
      }
    }
  }

  execute(commandEncoder: GPUCommandEncoder, frameData: FrameData): void {
    const casters = this.valid ? this.casters(frameData) : [];
    if (casters.length === 0) {
      // Nothing to render AND nothing to hide: `prepare` left the parameters marked invalid, so
      // the shading returns 1 without sampling and a stale map cannot leak into the picture.
      // Skipping the pass keeps a stage with no characters from clearing the map every frame.
      return;
    }

    const renderPass = commandEncoder.beginRenderPass({
      label: 'character_shadow_pass',
      timestampWrites: this.gpuPassTimer.timestampWrites(commandEncoder, 'characterShadow'),
      colorAttachments: [],
      depthStencilAttachment: {
        view: this.targets.getShadowView(),
        depthClearValue: 1.0,
        depthLoadOp: 'clear',
        depthStoreOp: 'store',
      },
    });

    renderPass.setBindGroup(1, this.ensureCameraBindGroup());

    // Grouped by pipeline: solid, cutout, dissolving, dissolving cutout
    const rank = (renderable: RenderData) =>
      (isCutout(renderable) ? 1 : 0) + (isDissolving(renderable) ? 2 : 0);
    const ordered = [...casters].sort((a, b) => rank(a) - rank(b));
    let boundPipeline: GPURenderPipeline | undefined;
    let boundCutout: GPUBindGroup | undefined;
    let boundDissolve: GPUBindGroup | undefined;
    let boundGeometryId: string | undefined;
    let boundMvpKey: string | undefined;
    for (const renderable of ordered) {
      const cutout = isCutout(renderable)
        ? this.cutoutBindings.get(renderable.materialKey)
        : undefined;
      const dissolve = isDissolving(renderable)
        ? this.dissolveBindings.get(renderable.materialKey)
        : undefined;
      const pipeline = this.pipelines.get(this.pipelineRequest(!!cutout, !!dissolve));
      if (pipeline !== boundPipeline) {
        renderPass.setPipeline(pipeline);
        boundPipeline = pipeline;
        // A dissolving solid caster's pipeline has no cutout group of its own
        if (dissolve && !cutout) {
          renderPass.setBindGroup(2, getOrCreateEmptyBindGroup(this.bindGroupManager));
          boundCutout = undefined;
        }
      }
      if (cutout && cutout !== boundCutout) {
        renderPass.setBindGroup(2, cutout);
        boundCutout = cutout;
      }
      if (dissolve && dissolve !== boundDissolve) {
        renderPass.setBindGroup(HGRP_DISSOLVE_CLIP_GROUP, dissolve);
        boundDissolve = dissolve;
      }
      const geometry = this.geometryManager.createGeometryFromData(drawGeometryId(renderable), {
        geometryData: renderable.geometryData,
      });
      const mvpKey = mvpBindingKey(renderable, geometry);
      if (mvpKey !== boundMvpKey) {
        renderPass.setBindGroup(
          0,
          this.mvpUniformManager.updateMVPUniforms(renderable, geometry, frameData),
        );
        boundMvpKey = mvpKey;
      }
      if (renderable.geometryId !== boundGeometryId) {
        renderPass.setVertexBuffer(0, geometry.vertexBuffer);
        renderPass.setIndexBuffer(geometry.indexBuffer, geometry.indexFormat);
        boundGeometryId = renderable.geometryId;
      }
      renderPass.drawIndexed(geometry.indexCount);
    }

    renderPass.end();
  }

  // Which materials occlude is the contract's call (material/hgrp hgrpCastsCharacterShadow)
  private casters(frameData: FrameData): RenderData[] {
    return frameData.renderables.filter(
      (renderable) =>
        renderable.material.materialType === 'hgrp' &&
        renderable.castShadow &&
        hgrpCastsCharacterShadow(renderable.material as HGRPMaterialDescriptor),
    );
  }

  private cameraBuffer(): GPUBuffer {
    return this.bufferManager.createCustomBuffer(persistent('character_shadow_camera'), {
      type: BufferType.UNIFORM,
      size: 64,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    });
  }

  private ensureCameraBindGroup(): GPUBindGroup {
    if (!this.cameraBindGroup) {
      this.cameraBindGroup = this.device.createBindGroup({
        label: 'character_shadow_camera_bind_group',
        layout: this.cameraLayout(),
        entries: [{ binding: 0, resource: { buffer: this.cameraBuffer() } }],
      });
    }
    return this.cameraBindGroup;
  }

  private cameraLayout(): GPUBindGroupLayout {
    return this.bindGroupManager.createBindGroupLayout(
      persistent('character_shadow_camera_layout'),
      {
        entries: [{ binding: 0, visibility: GPUShaderStage.VERTEX, buffer: { type: 'uniform' } }],
        label: 'character_shadow_camera_layout',
      },
    );
  }

  private pipelineRequest(cutout: boolean, dissolve: boolean): RenderPipelineRequest {
    return {
      key: `${cutout ? 'cutout' : 'solid'}${dissolve ? ':dissolve' : ''}`,
      describe: () => this.describePipeline(cutout, dissolve),
    };
  }

  private describePipeline(cutout: boolean, dissolve: boolean): GPURenderPipelineDescriptor {
    const mvpLayout = this.bindGroupManager.getBindGroupLayout('mvpBindGroupLayout');
    if (!mvpLayout) {
      throw new Error('MVP bind group layout not found for the character shadow pipeline');
    }

    this.shaderModule ??= this.device.createShaderModule({
      label: 'character_shadow_shader',
      code: `${gltfMorphingShader}\n${gltfSkinningShader}\n${hgrpDissolveClipWgsl()}\n${characterShadowShader}`,
    });
    const label = `character_shadow${cutout ? '_cutout' : ''}${dissolve ? '_dissolve' : ''}`;
    const cutoutLayout = cutout
      ? getOrCreateHGRPShadowCutoutBindGroupLayout(this.bindGroupManager)
      : getOrCreateEmptyBindGroupLayout(this.bindGroupManager);
    const bindGroupLayouts = dissolve
      ? [
          mvpLayout,
          this.cameraLayout(),
          cutoutLayout,
          getOrCreateHGRPDissolveClipBindGroupLayout(this.bindGroupManager),
        ]
      : cutout
        ? [mvpLayout, this.cameraLayout(), cutoutLayout]
        : [mvpLayout, this.cameraLayout()];
    const fragmentEntry = dissolve
      ? cutout
        ? 'fs_cutout_dissolve'
        : 'fs_dissolve'
      : cutout
        ? 'fs_cutout'
        : undefined;

    return {
      label: `${label}_pipeline`,
      layout: this.device.createPipelineLayout({
        label: `${label}_pipeline_layout`,
        bindGroupLayouts,
      }),
      vertex: {
        module: this.shaderModule,
        entryPoint: dissolve ? 'vs_dissolve' : cutout ? 'vs_cutout' : 'vs_main',
        buffers: [createGltfVertexBufferLayout()],
      },
      fragment: fragmentEntry
        ? { module: this.shaderModule, entryPoint: fragmentEntry, targets: [] }
        : undefined,
      // Cull nothing: hair cards and skirts are open surfaces, and culling either face of them
      // punches holes in the occluder. Acne is handled by the depth bias below plus the
      // shading's normal offset.
      primitive: { topology: 'triangle-list', cullMode: 'none', frontFace: 'ccw' },
      depthStencil: {
        format: this.targets.getShadowFormat(),
        depthWriteEnabled: true,
        depthCompare: 'less',
        depthBias: 2,
        depthBiasSlopeScale: 2.5,
      },
    };
  }
}

// A dissolving material casts only what its color pass keeps (material/hgrp characterDissolve)
function isDissolving(renderable: RenderData): boolean {
  return hgrpPermutationEnables(
    (renderable.material as HGRPMaterialDescriptor).permutation,
    'characterDissolve',
  );
}

// Alpha-tested materials cast through the cutout pipeline (material/hgrp hgrpShadowCutout)
function isCutout(renderable: RenderData): boolean {
  return (renderable.material as HGRPMaterialDescriptor).alphaMode === 'mask';
}
