import sceneColorScaleShader from '../../core/shaders/passes/scene_color_scale.wgsl';
import { Vec3 } from '../../../types/base';
import { Inject, ServiceTokens } from '../../core/decorators';
import {
  RenderPipelineCache,
  RenderPipelineRequest,
} from '../../core/pipeline/RenderPipelineCache';
import { WebGPUContext } from '../../core/WebGPUContext';

// A component at or above this scales nothing visible (VFXSceneDark treats dark 0.99 as off)
const IDENTITY = 0.99;

/**
 * The game's SceneColorAdjustment draw (HGVFXManager, the VFXSceneDark effects): the forward
 * target scaled by FrameData's `scene.colorScale`, after the opaque walks and before the
 * transparents, everywhere but on the characters. A fullscreen multiply (Blend DstColor Zero)
 * whose stencil test is the game's: Ref 3, ReadMask 71, Comp Greater — every character stamps
 * bit 2, so its pixels fail and keep their colour. The scale goes in as the blend constant, so
 * the stage owns no buffer or bind group.
 */
export class SceneColorScaleStage {
  private readonly pipelines = new RenderPipelineCache(() => this.device);
  private module?: GPUShaderModule;

  @Inject(ServiceTokens.WEBGPU_DEVICE) private accessor device!: GPUDevice;
  @Inject(ServiceTokens.WEBGPU_CONTEXT) private accessor context!: WebGPUContext;

  async preload(): Promise<void> {
    await this.pipelines.compile(this.pipelineRequest());
  }

  /** Encode the multiply; the caller's encode-state cache is invalid afterwards. */
  encode(renderPass: GPURenderPassEncoder, scale: Vec3): void {
    if (scale[0] >= IDENTITY && scale[1] >= IDENTITY && scale[2] >= IDENTITY) return;
    renderPass.setPipeline(this.pipelines.get(this.pipelineRequest()));
    renderPass.setBlendConstant([scale[0], scale[1], scale[2], 1]);
    renderPass.setStencilReference(3);
    renderPass.draw(3);
  }

  private pipelineRequest(): RenderPipelineRequest {
    return {
      key: 'scene_color_scale',
      describe: () => {
        this.module ??= this.device.createShaderModule({
          label: 'scene_color_scale',
          code: sceneColorScaleShader,
        });
        const stencil: GPUStencilFaceState = {
          compare: 'greater',
          passOp: 'keep',
          failOp: 'keep',
          depthFailOp: 'keep',
        };
        return {
          label: 'scene_color_scale_pipeline',
          layout: this.device.createPipelineLayout({
            label: 'scene_color_scale_pipeline_layout',
            bindGroupLayouts: [],
          }),
          vertex: { module: this.module, entryPoint: 'vs_main' },
          fragment: {
            module: this.module,
            entryPoint: 'fs_main',
            targets: [
              {
                format: this.context.getSceneColorFormat(),
                blend: {
                  color: { operation: 'add', srcFactor: 'zero', dstFactor: 'constant' },
                  alpha: { operation: 'add', srcFactor: 'zero', dstFactor: 'one' },
                },
              },
            ],
          },
          primitive: { topology: 'triangle-list' },
          depthStencil: {
            format: this.context.getDepthStencilFormat(),
            depthWriteEnabled: false,
            depthCompare: 'always',
            stencilFront: stencil,
            stencilBack: stencil,
            stencilReadMask: 71,
            stencilWriteMask: 0,
          },
        };
      },
    };
  }
}
