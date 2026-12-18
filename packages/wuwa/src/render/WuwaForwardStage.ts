import { FrameData } from '@renderer/frame/types';
import { sceneDepthCompare } from '@renderer/frame/sceneDepth';
import { BindGroupManager } from '@renderer/webGPU/core/BindGroupManager';
import { Inject, ServiceTokens } from '@renderer/webGPU/core/decorators';
import { drawGeometryId } from '@renderer/webGPU/core/drawOwnership';
import { GeometryManager } from '@renderer/webGPU/core/GeometryManager';
import type {
  FamilyForwardStage,
  FamilyStageDraws,
  ForwardAnchor,
  ForwardStageGlobals,
} from '@renderer/webGPU/core/materialFamily';
import { MVPUniformManager, mvpBindingKey } from '@renderer/webGPU/core/MVPUniformManager';
import {
  RenderPipelineCache,
  type RenderPipelineRequest,
} from '@renderer/webGPU/core/pipeline/PipelineCache';
import { createGltfVertexBufferLayout } from '@renderer/webGPU/core/pipeline/vertexLayouts';
import { ShaderManager } from '@renderer/webGPU/core/shaders/ShaderManager';
import { getOrCreateShadingFrameBindGroupLayout } from '@renderer/webGPU/core/shadingResources';
import { WebGPUContext } from '@renderer/webGPU/core/WebGPUContext';
import { type DrawItem, drawBindGroup } from '@renderer/webGPU/renderer/frame/DrawListBuilder';
import { WuwaMaterialBinder } from './binder';
import {
  WUWA_BANGS_LIST,
  WUWA_OUTSIDE_STAMP_REF,
  WuwaBangsPasses,
  wuwaOutsideStampStencil,
} from './WuwaBangsPasses';
import { wuwaOutlineBindGroupLayout } from './resources';
import { WUWA_OUTLINE_SHADER_ID } from './shaderModules';

/** The family's stage lists (MaterialDrawRoute.stageLists). */
export const WUWA_STAGE_LIST = {
  /**
   * The outline hulls of the opaque parts whose section has an OL_* pass, encoded right after the
   * opaque walk: what keeps a hull to the silhouette ring is its own part's depth, already down.
   */
  outline: 'outline',
  ...WUWA_BANGS_LIST,
} as const;

const NO_DRAWS: DrawItem[] = [];

/**
 * The wuwa draws that are not one main draw per material: the outline hulls and the bangs passes
 * (WuwaBangsPasses). The hulls' pipeline is built here rather than through the semantic pipeline
 * key, which cannot express front-face culling; per material it binds the outline's own group 2
 * (WuwaMaterialBinder).
 */
export class WuwaForwardStage implements FamilyForwardStage {
  @Inject(ServiceTokens.WEBGPU_DEVICE) private accessor device!: GPUDevice;
  @Inject(ServiceTokens.WEBGPU_CONTEXT) private accessor context!: WebGPUContext;
  @Inject(ServiceTokens.SHADER_MANAGER) private accessor shaderManager!: ShaderManager;
  @Inject(ServiceTokens.BIND_GROUP_MANAGER) private accessor bindGroupManager!: BindGroupManager;
  @Inject(ServiceTokens.MVP_UNIFORM_MANAGER) private accessor mvpUniformManager!: MVPUniformManager;
  @Inject(ServiceTokens.GEOMETRY_MANAGER) private accessor geometryManager!: GeometryManager;

  private readonly binder = new WuwaMaterialBinder();
  private readonly pipelines = new RenderPipelineCache(() => this.device);
  private readonly bangs: WuwaBangsPasses;

  constructor(private readonly globals: ForwardStageGlobals) {
    this.bangs = new WuwaBangsPasses(globals, this.binder);
  }

  async preload(draws: FamilyStageDraws): Promise<void> {
    await this.bangs.preload(draws);
    const items = draws.get(WUWA_STAGE_LIST.outline) ?? NO_DRAWS;
    if (items.length === 0) return;
    for (const { renderable } of items) {
      this.geometryManager.drawGeometry(drawGeometryId(renderable), renderable.geometryData);
      this.binder.ensureOutlineBindGroup(renderable);
    }
    await this.pipelines.compile(this.outlinePipeline());
  }

  async prepare(draws: FamilyStageDraws): Promise<void> {
    await this.bangs.prepare(draws);
    const items = draws.get(WUWA_STAGE_LIST.outline) ?? NO_DRAWS;
    const bound = new Map<string, GPUBindGroup>();
    for (const item of items) {
      const { renderable } = item;
      item.pipeline = this.pipelines.get(this.outlinePipeline());
      item.geometry = this.geometryManager.drawGeometry(
        drawGeometryId(renderable),
        renderable.geometryData,
      );
      let bindGroup = bound.get(renderable.materialKey);
      if (!bindGroup) {
        bindGroup = this.binder.ensureOutlineBindGroup(renderable);
        bound.set(renderable.materialKey, bindGroup);
      }
      item.bindGroup = bindGroup;
    }
  }

  encode(
    anchor: ForwardAnchor,
    renderPass: GPURenderPassEncoder,
    draws: FamilyStageDraws,
    frameData: FrameData,
  ): void {
    if (anchor !== 'afterOpaque') return;
    this.bangs.encodeBeforeOutline(renderPass, draws, frameData);
    this.encodeOutline(renderPass, draws, frameData);
    this.bangs.encodeAfterOutline(renderPass, draws, frameData);
  }

  private encodeOutline(
    renderPass: GPURenderPassEncoder,
    draws: FamilyStageDraws,
    frameData: FrameData,
  ): void {
    const items = draws.get(WUWA_STAGE_LIST.outline) ?? NO_DRAWS;
    if (items.length === 0) return;

    let boundPipeline: GPURenderPipeline | undefined;
    let boundMaterialKey: string | undefined;
    let boundGeometryId: string | undefined;
    let boundMvpKey: string | undefined;
    renderPass.setBindGroup(3, this.globals.getFrameBindGroup());
    renderPass.setStencilReference(WUWA_OUTSIDE_STAMP_REF);
    for (const item of items) {
      const { renderable } = item;
      const geometry = item.geometry!;
      if (item.pipeline !== boundPipeline) {
        renderPass.setPipeline(item.pipeline!);
        boundPipeline = item.pipeline;
      }
      if (renderable.materialKey !== boundMaterialKey) {
        renderPass.setBindGroup(2, drawBindGroup(item));
        boundMaterialKey = renderable.materialKey;
      }
      if (renderable.geometryId !== boundGeometryId) {
        renderPass.setVertexBuffer(0, geometry.vertexBuffer);
        renderPass.setIndexBuffer(geometry.indexBuffer, geometry.indexFormat);
        boundGeometryId = renderable.geometryId;
      }
      const mvpKey = mvpBindingKey(renderable, geometry);
      if (mvpKey !== boundMvpKey) {
        // Same uniformKey as the main draw: the shared bind group, its data already uploaded
        renderPass.setBindGroup(
          1,
          this.mvpUniformManager.updateMVPUniforms(renderable, geometry, frameData),
        );
        boundMvpKey = mvpKey;
      }
      renderPass.drawIndexed(geometry.indexCount);
    }
  }

  private outlinePipeline(): RenderPipelineRequest {
    return {
      key: 'wuwa_outline',
      describe: () => {
        const module = this.shaderManager.getShaderModule(WUWA_OUTLINE_SHADER_ID);
        if (!module) throw new Error('Wuwa outline shader module not compiled');
        const timeLayout = this.bindGroupManager.getBindGroupLayout('timeBindGroupLayout');
        const mvpLayout = this.bindGroupManager.getBindGroupLayout('mvpBindGroupLayout');
        if (!timeLayout || !mvpLayout) {
          throw new Error('Time/MVP bind group layouts not found for the wuwa outline pipeline');
        }
        return {
          label: 'wuwa_outline_pipeline',
          layout: this.device.createPipelineLayout({
            label: 'wuwa_outline_pipeline_layout',
            bindGroupLayouts: [
              timeLayout,
              mvpLayout,
              wuwaOutlineBindGroupLayout(this.bindGroupManager),
              getOrCreateShadingFrameBindGroupLayout(this.bindGroupManager),
            ],
          }),
          vertex: { module, entryPoint: 'vs_main', buffers: [createGltfVertexBufferLayout()] },
          fragment: {
            module,
            entryPoint: 'fs_main',
            // Blended by the stroke's coverage: a sub-pixel stroke drawn one pixel wide
            targets: [
              {
                format: this.context.getSceneColorFormat(),
                blend: {
                  color: { srcFactor: 'src-alpha', dstFactor: 'one-minus-src-alpha' },
                  alpha: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha' },
                },
              },
            ],
          },
          // Inverted hull: only the extruded back faces show
          primitive: { topology: 'triangle-list', cullMode: 'front', frontFace: 'ccw' },
          depthStencil: {
            format: this.context.getDepthStencilFormat(),
            depthWriteEnabled: true,
            depthCompare: sceneDepthCompare('less-equal'),
            // Off the HET stamp: there the hair in front leaves no depth for a hull to hide behind
            ...wuwaOutsideStampStencil(),
          },
        };
      },
    };
  }
}
