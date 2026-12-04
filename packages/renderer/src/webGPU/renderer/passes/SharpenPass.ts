import sharpenShader from '../../core/shaders/passes/sharpen.wgsl';
import { Inject, ServiceTokens } from '../../core/decorators';
import { GPUPassTimer } from '../../core/GPUPassTimer';

// The game's Sharpen pass (passes/sharpen.wgsl). Its `_SharpenParams` are set per scene by the
// post volume and are not in the export, so they are knobs here; the TAAU resolve's own
// sharpening (renderpipeline.json min/max 0.1 / 0.8) is a different filter folded into its
// reconstruction and is not ported.
export const sharpenSettings = {
  enabled: true,
  amount: 0.5,
  radius: 1,
  threshold: 0,
  taps: 4 as 1 | 2 | 4,
};

/**
 * Sharpens the anti-aliased LDR image into its own texture, which the presenting blit then
 * reads. Renderer-private, built the same way as BlitPass.
 */
export class SharpenPass {
  private pipeline?: GPURenderPipeline;
  private bindGroupLayout?: GPUBindGroupLayout;
  private sampler?: GPUSampler;
  private paramsBuffer?: GPUBuffer;
  private output?: GPUTexture;
  private bindGroup?: GPUBindGroup;
  private bindGroupInput?: GPUTexture;
  private readonly paramsData = new Float32Array(4);

  @Inject(ServiceTokens.WEBGPU_DEVICE) private accessor device!: GPUDevice;
  @Inject(ServiceTokens.GPU_PASS_TIMER) private accessor gpuPassTimer!: GPUPassTimer;

  execute(commandEncoder: GPUCommandEncoder, input: GPUTexture): GPUTexture {
    const pipeline = this.ensurePipeline();
    const output = this.ensureOutput(input);
    this.paramsData.set([
      sharpenSettings.amount,
      sharpenSettings.radius,
      sharpenSettings.threshold,
      sharpenSettings.taps,
    ]);
    this.device.queue.writeBuffer(this.paramsBuffer!, 0, this.paramsData);

    const renderPass = commandEncoder.beginRenderPass({
      label: 'sharpen_pass',
      timestampWrites: this.gpuPassTimer.timestampWrites(commandEncoder, 'sharpen'),
      colorAttachments: [
        { view: output.createView(), loadOp: 'clear', storeOp: 'store', clearValue: [0, 0, 0, 1] },
      ],
    });
    renderPass.setPipeline(pipeline);
    renderPass.setBindGroup(0, this.ensureBindGroup(input));
    renderPass.draw(3);
    renderPass.end();
    return output;
  }

  private ensureOutput(input: GPUTexture): GPUTexture {
    if (
      !this.output ||
      this.output.width !== input.width ||
      this.output.height !== input.height ||
      this.output.format !== input.format
    ) {
      this.output?.destroy();
      this.output = this.device.createTexture({
        label: 'sharpenOutput',
        size: [input.width, input.height],
        format: input.format,
        usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING,
      });
    }
    return this.output;
  }

  private ensurePipeline(): GPURenderPipeline {
    if (this.pipeline) {
      return this.pipeline;
    }
    const module = this.device.createShaderModule({ label: 'sharpen_shader', code: sharpenShader });
    this.bindGroupLayout = this.device.createBindGroupLayout({
      label: 'sharpen_bind_group_layout',
      entries: [
        { binding: 0, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: 'float' } },
        { binding: 1, visibility: GPUShaderStage.FRAGMENT, sampler: { type: 'filtering' } },
        { binding: 2, visibility: GPUShaderStage.FRAGMENT, buffer: { type: 'uniform' } },
      ],
    });
    this.sampler = this.device.createSampler({
      label: 'sharpen_sampler',
      magFilter: 'linear',
      minFilter: 'linear',
    });
    this.paramsBuffer = this.device.createBuffer({
      label: 'sharpen_params',
      size: 16,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    });
    this.pipeline = this.device.createRenderPipeline({
      label: 'sharpen_pipeline',
      layout: this.device.createPipelineLayout({
        label: 'sharpen_pipeline_layout',
        bindGroupLayouts: [this.bindGroupLayout],
      }),
      vertex: { module, entryPoint: 'vs_main' },
      // The output has the input's format (the LDR target or the TAA history)
      fragment: { module, entryPoint: 'fs_main', targets: [{ format: 'rgba8unorm' }] },
      primitive: { topology: 'triangle-list' },
    });
    return this.pipeline;
  }

  private ensureBindGroup(input: GPUTexture): GPUBindGroup {
    if (this.bindGroup && this.bindGroupInput === input) {
      return this.bindGroup;
    }
    this.bindGroup = this.device.createBindGroup({
      label: 'sharpen_bind_group',
      layout: this.bindGroupLayout!,
      entries: [
        { binding: 0, resource: input.createView() },
        { binding: 1, resource: this.sampler! },
        { binding: 2, resource: { buffer: this.paramsBuffer! } },
      ],
    });
    this.bindGroupInput = input;
    return this.bindGroup;
  }
}
