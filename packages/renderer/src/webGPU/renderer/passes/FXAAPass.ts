import fxaaShader from '../../core/shaders/passes/fxaa.wgsl';
import { Inject, ServiceTokens } from '../../core/decorators';
import { GPUPassTimer } from '../../core/GPUPassTimer';

/**
 * FXAA Pass
 *
 * Anti-aliasing over the tonemap's ENCODED LDR image (or the TAA resolve), into its own
 * texture of the input's format: the AA stage of the post chain, which the sharpen and the
 * presenting blit follow — the reference look sharpens the anti-aliased image, so the filter that
 * softens texture detail must run first. Fixed post-process pass, builds its shader/pipeline
 * directly — same rules as TonemapPass. Renderer-private, constructor-wired.
 */
export class FXAAPass {
  private pipeline?: GPURenderPipeline;
  private bindGroupLayout?: GPUBindGroupLayout;
  private bindGroup?: GPUBindGroup;
  private bindGroupInput?: GPUTexture;
  private sampler?: GPUSampler;
  private output?: GPUTexture;

  @Inject(ServiceTokens.WEBGPU_DEVICE) private accessor device!: GPUDevice;
  @Inject(ServiceTokens.GPU_PASS_TIMER) private accessor gpuPassTimer!: GPUPassTimer;

  execute(commandEncoder: GPUCommandEncoder, input: GPUTexture): GPUTexture {
    const pipeline = this.ensurePipeline();
    const output = this.ensureOutput(input);

    const renderPass = commandEncoder.beginRenderPass({
      label: 'fxaa_pass',
      timestampWrites: this.gpuPassTimer.timestampWrites(commandEncoder, 'fxaa'),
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
        label: 'fxaaOutput',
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

    const shaderModule = this.device.createShaderModule({
      label: 'fxaa_shader',
      code: fxaaShader,
    });
    this.sampler = this.device.createSampler({
      label: 'fxaa_sampler',
      magFilter: 'linear',
      minFilter: 'linear',
      addressModeU: 'clamp-to-edge',
      addressModeV: 'clamp-to-edge',
    });
    this.bindGroupLayout = this.device.createBindGroupLayout({
      label: 'fxaa_bind_group_layout',
      entries: [
        { binding: 0, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: 'float' } },
        { binding: 1, visibility: GPUShaderStage.FRAGMENT, sampler: { type: 'filtering' } },
      ],
    });

    this.pipeline = this.device.createRenderPipeline({
      label: 'fxaa_pipeline',
      layout: this.device.createPipelineLayout({
        label: 'fxaa_pipeline_layout',
        bindGroupLayouts: [this.bindGroupLayout],
      }),
      vertex: { module: shaderModule, entryPoint: 'vs_main' },
      fragment: {
        module: shaderModule,
        entryPoint: 'fs_main',
        // The output has the input's format (the LDR target or the TAA history)
        targets: [{ format: 'rgba8unorm' }],
      },
      primitive: { topology: 'triangle-list' },
    });

    return this.pipeline;
  }

  private ensureBindGroup(input: GPUTexture): GPUBindGroup {
    if (this.bindGroup && this.bindGroupInput === input) {
      return this.bindGroup;
    }

    this.bindGroup = this.device.createBindGroup({
      label: 'fxaa_bind_group',
      layout: this.bindGroupLayout!,
      entries: [
        { binding: 0, resource: input.createView() },
        { binding: 1, resource: this.sampler! },
      ],
    });
    this.bindGroupInput = input;
    return this.bindGroup;
  }
}
