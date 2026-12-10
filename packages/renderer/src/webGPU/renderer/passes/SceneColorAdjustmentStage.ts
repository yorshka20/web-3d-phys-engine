import sceneColorAdjustmentShader from '../../core/shaders/passes/scene_color_adjustment.wgsl';
import type { SceneColorAdjustment } from '../../../frame/types';
import { Inject, ServiceTokens } from '../../core/decorators';
import { RenderPipelineCache, RenderPipelineRequest } from '../../core/pipeline/PipelineCache';
import { WebGPUContext } from '../../core/WebGPUContext';

// A scale or saturation at or above this changes nothing visible (VFXSceneDark treats dark 0.99
// as off)
const IDENTITY = 0.99;

type Mode = 'scale' | 'saturate';

/**
 * The SceneColorAdjustment draw (the VFXSceneDark effects): the forward target scaled by
 * FrameData's `scene.colorAdjustment`, and desaturated when it asks, after the opaque walks and
 * before the transparents, everywhere but on the characters. A fullscreen draw whose stencil test
 * is Ref 3, ReadMask 71, Comp Greater — every character stamps bit 2, so its pixels fail and keep
 * their colour. Scaling alone is a multiply (Blend DstColor Zero) inside the forward pass, the
 * scale as the blend constant; desaturating reads the target, so it draws in a pass of its own
 * over the target's copy (the ENABLE_SATURATION variant, Blend One Zero).
 */
export class SceneColorAdjustmentStage {
  private readonly pipelines = new RenderPipelineCache(() => this.device);
  private module?: GPUShaderModule;
  private bindGroupLayout?: GPUBindGroupLayout;
  private saturationBuffer?: GPUBuffer;
  private bindGroup?: { copy: GPUTexture; group: GPUBindGroup };
  private readonly saturation = new Float32Array(4);

  @Inject(ServiceTokens.WEBGPU_DEVICE) private accessor device!: GPUDevice;
  @Inject(ServiceTokens.WEBGPU_CONTEXT) private accessor context!: WebGPUContext;

  async preload(): Promise<void> {
    await Promise.all([
      this.pipelines.compile(this.pipelineRequest('scale')),
      this.pipelines.compile(this.pipelineRequest('saturate')),
    ]);
  }

  /** Whether `adjustment` reads the target: then it is encoded in a pass of its own. */
  readsSceneColor(adjustment: SceneColorAdjustment): boolean {
    return adjustment.saturation < IDENTITY;
  }

  /**
   * Encode the adjustment, reading `sceneColorCopy` when it desaturates; the caller's
   * encode-state cache is invalid afterwards.
   */
  encode(
    renderPass: GPURenderPassEncoder,
    adjustment: SceneColorAdjustment,
    sceneColorCopy: GPUTexture,
  ): void {
    const { scale } = adjustment;
    const saturate = this.readsSceneColor(adjustment);
    if (!saturate && scale[0] >= IDENTITY && scale[1] >= IDENTITY && scale[2] >= IDENTITY) {
      return;
    }
    renderPass.setPipeline(
      this.pipelines.get(this.pipelineRequest(saturate ? 'saturate' : 'scale')),
    );
    if (saturate) {
      this.saturation[0] = adjustment.saturation;
      this.device.queue.writeBuffer(this.ensureSaturationBuffer(), 0, this.saturation);
      renderPass.setBindGroup(0, this.ensureBindGroup(sceneColorCopy));
    }
    renderPass.setBlendConstant([scale[0], scale[1], scale[2], 1]);
    renderPass.setStencilReference(3);
    renderPass.draw(3);
  }

  private ensureSaturationBuffer(): GPUBuffer {
    this.saturationBuffer ??= this.device.createBuffer({
      label: 'scene_color_saturation',
      size: this.saturation.byteLength,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    });
    return this.saturationBuffer;
  }

  // The copy is recreated on resize: the group follows the texture it was made for
  private ensureBindGroup(copy: GPUTexture): GPUBindGroup {
    if (this.bindGroup?.copy !== copy) {
      this.bindGroup = {
        copy,
        group: this.device.createBindGroup({
          label: 'scene_color_adjustment_bind_group',
          layout: this.ensureBindGroupLayout(),
          entries: [
            { binding: 0, resource: copy.createView() },
            { binding: 1, resource: { buffer: this.ensureSaturationBuffer() } },
          ],
        }),
      };
    }
    return this.bindGroup.group;
  }

  private ensureBindGroupLayout(): GPUBindGroupLayout {
    this.bindGroupLayout ??= this.device.createBindGroupLayout({
      label: 'scene_color_adjustment_bind_group_layout',
      entries: [
        {
          binding: 0,
          visibility: GPUShaderStage.FRAGMENT,
          texture: { sampleType: 'unfilterable-float' },
        },
        { binding: 1, visibility: GPUShaderStage.FRAGMENT, buffer: { type: 'uniform' } },
      ],
    });
    return this.bindGroupLayout;
  }

  private pipelineRequest(mode: Mode): RenderPipelineRequest {
    return {
      key: `scene_color_adjustment_${mode}`,
      describe: () => {
        this.module ??= this.device.createShaderModule({
          label: 'scene_color_adjustment',
          code: sceneColorAdjustmentShader,
        });
        const stencil: GPUStencilFaceState = {
          compare: 'greater',
          passOp: 'keep',
          failOp: 'keep',
          depthFailOp: 'keep',
        };
        const color: GPUBlendComponent =
          mode === 'scale'
            ? { operation: 'add', srcFactor: 'zero', dstFactor: 'constant' }
            : { operation: 'add', srcFactor: 'constant', dstFactor: 'zero' };
        return {
          label: `scene_color_adjustment_${mode}_pipeline`,
          layout: this.device.createPipelineLayout({
            label: `scene_color_adjustment_${mode}_pipeline_layout`,
            bindGroupLayouts: mode === 'scale' ? [] : [this.ensureBindGroupLayout()],
          }),
          vertex: { module: this.module, entryPoint: 'vs_main' },
          fragment: {
            module: this.module,
            entryPoint: mode === 'scale' ? 'fs_scale' : 'fs_saturate',
            targets: [
              {
                format: this.context.getSceneColorFormat(),
                blend: {
                  color,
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
