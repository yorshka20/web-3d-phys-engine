import { FrameData, RenderData } from '@renderer/frame/types';
import { Inject, ServiceTokens } from '../../core/decorators';
import { WebGPUContext } from '../../core/WebGPUContext';
import { HGRPMaterialDescriptor, hgrpPermutationEnables } from '@renderer/material/hgrp';
import gltfMorphingShader from '../../core/shaders/core/gltf_morphing.wgsl';
import gltfSkinningShader from '../../core/shaders/core/gltf_skinning.wgsl';
import depthPrepassShader from '../../core/shaders/passes/depth_prepass.wgsl';
import { BindGroupManager } from '../../core/BindGroupManager';
import { GeometryManager } from '../../core/GeometryManager';
import {
  getOrCreateEmptyBindGroup,
  getOrCreateEmptyBindGroupLayout,
  getOrCreateHGRPDissolveClipBindGroupLayout,
  HGRP_DISSOLVE_CLIP_GROUP,
} from '../../core/HGRPDissolveResources';
import { hgrpDissolveClipWgsl } from '../../core/shaders/dissolveClip';
import { MaterialBinder } from '../../core/MaterialBinder';
import { MVPUniformManager, mvpBindingKey } from '../../core/MVPUniformManager';
import {
  RenderPipelineCache,
  RenderPipelineRequest,
} from '../../core/pipeline/RenderPipelineCache';
import { createGltfVertexBufferLayout } from '../../core/pipeline/vertexLayouts';
import { GPUPassTimer } from '../../core/GPUPassTimer';
import { drawGeometryId } from '../../core/drawOwnership';

/** The prepass depth texture is recreated on resize, so its view arrives as a closure. */
export interface DepthPrepassTargets {
  getDepthView(): GPUTextureView;
}

/**
 * Depth Prepass
 *
 * Renders the HGRP character (opaque + mask draws) depth-only into its own depth texture,
 * which the forward pass samples for screen-space effects — the depth rim needs the scene
 * depth around a fragment while that fragment is being shaded, which the forward pass's own
 * depth attachment cannot provide. The game runs the same structure (its opaque materials
 * carry _ZTest Equal — evidence of a completed depth prepass).
 *
 * v1 scope: HGRP renderables only (the character — everything the rim reads edges from;
 * absent objects read as far plane, which the edge test treats as a silhouette, the desired
 * outcome). Cutout alpha is not evaluated (clipped regions leave depth — minor rim artifact
 * on cloth cutouts); a dissolving material (VFX_CHARACTER_DISSOLVE) is clipped, through its
 * own pipeline, exactly as its color pass clips it. The forward pass still writes its own
 * depth attachment; converging on
 * ZTest-Equal reuse of this texture is a later optimization.
 * Renderer-private, constructor-wired — same rules as ForwardPass.
 */
export class DepthPrepass {
  private shaderModule?: GPUShaderModule;
  private readonly pipelines = new RenderPipelineCache(() => this.device);
  // This frame's dissolve clip bind group per dissolving material, resolved in prepare
  private readonly dissolveBindings = new Map<string, GPUBindGroup>();

  @Inject(ServiceTokens.WEBGPU_DEVICE) private accessor device!: GPUDevice;
  @Inject(ServiceTokens.GPU_PASS_TIMER) private accessor gpuPassTimer!: GPUPassTimer;
  @Inject(ServiceTokens.WEBGPU_CONTEXT) private accessor context!: WebGPUContext;
  @Inject(ServiceTokens.BIND_GROUP_MANAGER) private accessor bindGroupManager!: BindGroupManager;
  @Inject(ServiceTokens.MVP_UNIFORM_MANAGER) private accessor mvpUniformManager!: MVPUniformManager;
  @Inject(ServiceTokens.GEOMETRY_MANAGER) private accessor geometryManager!: GeometryManager;
  @Inject(ServiceTokens.MATERIAL_BINDER) private accessor materialBinder!: MaterialBinder;

  constructor(private readonly targets: DepthPrepassTargets) {}

  /**
   * What the pass needs to draw these renderables, built ahead of the frame that first draws
   * them: their geometry and clip bindings, and the pipelines compiled off the frame.
   */
  async preload(frameData: FrameData): Promise<void> {
    const compiling: Promise<unknown>[] = [];
    for (const renderable of this.items(frameData)) {
      const dissolve = isDissolving(renderable);
      compiling.push(this.pipelines.compile(this.pipelineRequest(dissolve)));
      this.geometryManager.createGeometryFromData(drawGeometryId(renderable), {
        geometryData: renderable.geometryData,
      });
      if (dissolve) await this.materialBinder.ensureHGRPDissolveClipBindGroup(renderable);
    }
    await Promise.all(compiling);
  }

  /** Resolves the dissolving materials' clip bindings, which the synchronous encode reads. */
  async prepare(frameData: FrameData): Promise<void> {
    this.dissolveBindings.clear();
    for (const renderable of this.items(frameData)) {
      if (isDissolving(renderable) && !this.dissolveBindings.has(renderable.materialKey)) {
        this.dissolveBindings.set(
          renderable.materialKey,
          await this.materialBinder.ensureHGRPDissolveClipBindGroup(renderable),
        );
      }
    }
  }

  execute(commandEncoder: GPUCommandEncoder, frameData: FrameData): void {
    const items = this.items(frameData);

    // The pass always runs: rim sampling expects a cleared (far-plane) texture even when
    // nothing is drawn into it.
    const renderPass = commandEncoder.beginRenderPass({
      label: 'depth_prepass',
      timestampWrites: this.gpuPassTimer.timestampWrites(commandEncoder, 'depthPrepass'),
      colorAttachments: [],
      depthStencilAttachment: {
        view: this.targets.getDepthView(),
        depthClearValue: 1.0,
        depthLoadOp: 'clear',
        depthStoreOp: 'store',
      },
    });

    if (items.length > 0) {
      // Solid draws first, then the dissolving ones under the clip pipeline
      const ordered = [
        ...items.filter((renderable) => !isDissolving(renderable)),
        ...items.filter(isDissolving),
      ];
      let boundPipeline: GPURenderPipeline | undefined;
      let boundDissolve: GPUBindGroup | undefined;
      let boundGeometryId: string | undefined;
      let boundMvpKey: string | undefined;
      for (const renderable of ordered) {
        const dissolve = isDissolving(renderable)
          ? this.dissolveBindings.get(renderable.materialKey)
          : undefined;
        const pipeline = this.pipelines.get(this.pipelineRequest(!!dissolve));
        if (pipeline !== boundPipeline) {
          renderPass.setPipeline(pipeline);
          if (dissolve) {
            const empty = getOrCreateEmptyBindGroup(this.bindGroupManager);
            renderPass.setBindGroup(1, empty);
            renderPass.setBindGroup(2, empty);
          }
          boundPipeline = pipeline;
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
          const mvpBindGroup = this.mvpUniformManager.updateMVPUniforms(
            renderable,
            geometry,
            frameData,
          );
          renderPass.setBindGroup(0, mvpBindGroup);
          boundMvpKey = mvpKey;
        }
        if (renderable.geometryId !== boundGeometryId) {
          renderPass.setVertexBuffer(0, geometry.vertexBuffer);
          renderPass.setIndexBuffer(geometry.indexBuffer, geometry.indexFormat);
          boundGeometryId = renderable.geometryId;
        }
        renderPass.drawIndexed(geometry.indexCount);
      }
    }

    renderPass.end();
  }

  private items(frameData: FrameData): RenderData[] {
    return frameData.renderables.filter(
      (renderable) =>
        renderable.material.materialType === 'hgrp' &&
        (renderable.material as HGRPMaterialDescriptor).alphaMode !== 'blend',
    );
  }

  private ensureShaderModule(): GPUShaderModule {
    this.shaderModule ??= this.device.createShaderModule({
      label: 'depth_prepass_shader',
      // Standalone pass source, so the shared skinning fragment and the dissolve clip are
      // spliced in here rather than through the material-shader include machinery
      code: `${gltfMorphingShader}\n${gltfSkinningShader}\n${hgrpDissolveClipWgsl()}\n${depthPrepassShader}`,
    });
    return this.shaderModule;
  }

  private pipelineRequest(dissolve: boolean): RenderPipelineRequest {
    return {
      key: dissolve ? 'dissolve' : 'solid',
      describe: () => this.describePipeline(dissolve),
    };
  }

  private describePipeline(dissolve: boolean): GPURenderPipelineDescriptor {
    const mvpLayout = this.bindGroupManager.getBindGroupLayout('mvpBindGroupLayout');
    if (!mvpLayout) {
      throw new Error('MVP bind group layout not found for the depth prepass pipeline');
    }
    const empty = getOrCreateEmptyBindGroupLayout(this.bindGroupManager);
    const label = dissolve ? 'depth_prepass_dissolve' : 'depth_prepass';
    const shaderModule = this.ensureShaderModule();

    return {
      label: `${label}_pipeline`,
      layout: this.device.createPipelineLayout({
        label: `${label}_pipeline_layout`,
        bindGroupLayouts: dissolve
          ? [
              mvpLayout,
              empty,
              empty,
              getOrCreateHGRPDissolveClipBindGroupLayout(this.bindGroupManager),
            ]
          : [mvpLayout],
      }),
      vertex: {
        module: shaderModule,
        entryPoint: dissolve ? 'vs_dissolve' : 'vs_main',
        buffers: [createGltfVertexBufferLayout()],
      },
      // Depth-only: no color target. The solid pipeline has no fragment stage at all; the
      // dissolve one discards what the color pass dissolves. Cull nothing so open/double-sided
      // surfaces (skirts, hair cards) leave complete depth.
      fragment: dissolve
        ? { module: shaderModule, entryPoint: 'fs_dissolve', targets: [] }
        : undefined,
      primitive: { topology: 'triangle-list', cullMode: 'none', frontFace: 'ccw' },
      depthStencil: {
        format: this.context.getPrepassDepthFormat(),
        depthWriteEnabled: true,
        depthCompare: 'less',
      },
    };
  }
}

// The character dissolve clips the depth as it clips the color (material/hgrp characterDissolve)
function isDissolving(renderable: RenderData): boolean {
  return hgrpPermutationEnables(
    (renderable.material as HGRPMaterialDescriptor).permutation,
    'characterDissolve',
  );
}
