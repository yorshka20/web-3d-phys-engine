import bloomThresholdShader from '../../core/shaders/passes/bloom_threshold.wgsl';
import tonemapShader from '../../core/shaders/passes/tonemap.wgsl';
import { Inject, ServiceTokens } from '../../core/decorators';
import { sceneSettings } from '../sceneSettings';
import { bloomSettings, packBloomThreshold } from './BloomPass';
import { GPUPassTimer } from '../../core/GPUPassTimer';
import type { CameraData, SceneScreenEffects } from '../../../frame/types';
import type { Vec3 } from '../../../types/base';
import { sceneExposure } from '../autoExposure';

export interface TonemapTargets {
  getInputTexture(): GPUTexture;
  getBloomView(): GPUTextureView;
  getOutputView(): GPUTextureView;
}

// Global tonemap controls, mutated by the calibration GUI (module-scoped like the pass
// itself — TonemapPass is renderer-private and constructor-wired, not a DI service).
export const tonemapSettings = {
  // The exposure is sceneSettings.exposure: the pre-exposure of the stored scene color,
  // applied ahead of the bloom, so it is scene state the bloom pass reads too.
  // Grading after the curve, in the encoded (perceptual) domain: contrast about mid grey,
  // saturation about luma. Identity by default.
  contrast: 1.0,
  saturation: 1.0,
  // The color filter, a linear multiplier in AP1 ahead of the curve — the
  // `_ColorGradingCB_ColorFilter` of the reference grading, which applies it in that position.
  // Ahead of the curve a tint moves the mid-tones while a bright pixel still bleaches toward white;
  // a gain after the curve would tint the blacks instead. It stays identity: a global tint is the
  // wrong shape for a per-garment difference, and the grading stages that can lift one material
  // without the others (split toning, lift-gamma-gain) are not reproduced.
  colorFilter: [1.0, 1.0, 1.0] as [number, number, number],
};

/**
 * Tonemap Pass
 *
 * Exposes the HDR scene color (sceneSettings.exposure, a pre-exposure), composites
 * the bloom chain onto it in URP's uber-post form (bloomSettings intensity /
 * subtract / tint), applies the ACES curve and the manual sRGB encode, writing an ENCODED LDR
 * texture that the FXAA pass consumes (FXAA
 * expects perceptual-domain input, so the encode cannot be left to an sRGB view here).
 * Carries no debug code: the debug views are DebugViewPass, which reads this pass's output.
 * A fixed post-process pass with exactly one pipeline and no material variance, so it
 * builds its own shader module and pipeline directly instead of going through the
 * material-pipeline machinery (ShaderManager registration and semantic pipeline keys exist
 * for material shaders). Renderer-private, constructor-wired — same rules as ForwardPass.
 */
// How far from the screen's centre, in NDC, the radial blur and split centre may sit
const CENTER_REACH = 1.414;

export class TonemapPass {
  private pipeline?: GPURenderPipeline;
  private bindGroupLayout?: GPUBindGroupLayout;
  private bindGroup?: GPUBindGroup;
  private bindGroupInput?: GPUTexture;
  private bindGroupBloomView?: GPUTextureView;
  private linearClamp?: GPUSampler;
  private settingsBuffer?: GPUBuffer;
  // TonemapSettings in tonemap.wgsl: nine vec4s in struct order
  private readonly settingsData = new Float32Array(36);
  private readonly center = new Float32Array(4);

  @Inject(ServiceTokens.WEBGPU_DEVICE) private accessor device!: GPUDevice;
  @Inject(ServiceTokens.GPU_PASS_TIMER) private accessor gpuPassTimer!: GPUPassTimer;

  /**
   * `outputFormat` is the renderer's choice of LDR target format, not something the context
   * dictates, so it stays an argument. The three views are closures: the scene-color texture
   * is recreated on resize, and the bloom and output views can change per frame.
   */
  constructor(
    private readonly outputFormat: GPUTextureFormat,
    private readonly targets: TonemapTargets,
  ) {}

  execute(
    commandEncoder: GPUCommandEncoder,
    screenEffects: SceneScreenEffects,
    camera: CameraData | undefined,
  ): void {
    const pipeline = this.ensurePipeline();
    const bindGroup = this.ensureBindGroup();

    this.settingsData[0] = sceneExposure();
    this.settingsData[1] = tonemapSettings.contrast;
    this.settingsData[2] = tonemapSettings.saturation;
    this.settingsData.set(tonemapSettings.colorFilter, 4);
    packBloomThreshold(bloomSettings.threshold, this.settingsData, 8);
    this.settingsData[12] = bloomSettings.intensity;
    this.settingsData[13] = bloomSettings.subtract;
    this.settingsData.set(bloomSettings.tint, 16);
    this.packScreenEffects(screenEffects, camera);
    this.device.queue.writeBuffer(this.settingsBuffer!, 0, this.settingsData);

    const renderPass = commandEncoder.beginRenderPass({
      label: 'tonemap_pass',
      timestampWrites: this.gpuPassTimer.timestampWrites(commandEncoder, 'tonemap'),
      colorAttachments: [
        {
          view: this.targets.getOutputView(),
          loadOp: 'clear',
          storeOp: 'store',
          clearValue: [0, 0, 0, 1],
        },
      ],
    });

    renderPass.setPipeline(pipeline);
    renderPass.setBindGroup(0, bindGroup);
    renderPass.draw(3);
    renderPass.end();
  }

  // The blur and the split share one centre, the split's while it is on
  private packScreenEffects(effects: SceneScreenEffects, camera: CameraData | undefined): void {
    const { radialBlur, chromaticAberration, vignette } = effects;
    const data = this.settingsData;
    const split = chromaticAberration.intensity > 0;
    this.screenPoint(split ? chromaticAberration.center : radialBlur.center, camera);
    data[20] = this.center[0];
    data[21] = this.center[1];
    data[22] = Math.max(radialBlur.intensity, 0);
    data[23] = radialBlur.intensity > 0 ? radialBlur.power : 1;
    data[24] = Math.max(chromaticAberration.intensity, 0);
    data[25] =
      (radialBlur.intensity > 0 && radialBlur.averageSteps) ||
      (split && chromaticAberration.averageSteps)
        ? 1
        : 0;
    data.set(vignette.color, 28);
    // URP's vignette scales: three screen halves at full intensity, an exponent up to 5
    data[31] = Math.max(vignette.intensity, 0) * 3;
    data[32] = Math.max(vignette.smoothness * 5, 0.01);
    const input = this.targets.getInputTexture();
    data[33] = vignette.rounded ? input.width / input.height : 1;
  }

  // `point`'s viewport uv (y down) through the camera, the screen's middle when there is none or
  // it is behind the camera
  private screenPoint(point: Vec3 | null, camera: CameraData | undefined): void {
    const out = this.center;
    out[0] = 0.5;
    out[1] = 0.5;
    if (!point || !camera) return;
    const m = camera.viewProjectionMatrix;
    const [x, y, z] = point;
    const w = m[3] * x + m[7] * y + m[11] * z + m[15];
    if (w <= 1e-5) return;
    let nx = (m[0] * x + m[4] * y + m[8] * z + m[12]) / w;
    let ny = (m[1] * x + m[5] * y + m[9] * z + m[13]) / w;
    // The centre stays within the circle through the screen's corners: a point far off screen
    // would otherwise stretch every sample line across the frame
    const reach = Math.hypot(nx, ny);
    if (reach > CENTER_REACH) {
      nx *= CENTER_REACH / reach;
      ny *= CENTER_REACH / reach;
    }
    out[0] = nx * 0.5 + 0.5;
    out[1] = 0.5 - ny * 0.5;
  }

  private ensurePipeline(): GPURenderPipeline {
    if (this.pipeline) {
      return this.pipeline;
    }

    const shaderModule = this.device.createShaderModule({
      label: 'tonemap_shader',
      code: bloomThresholdShader + tonemapShader,
    });

    this.linearClamp = this.device.createSampler({
      label: 'tonemap_linear_clamp',
      magFilter: 'linear',
      minFilter: 'linear',
      addressModeU: 'clamp-to-edge',
      addressModeV: 'clamp-to-edge',
    });

    this.bindGroupLayout = this.device.createBindGroupLayout({
      label: 'tonemap_bind_group_layout',
      entries: [
        {
          binding: 0,
          visibility: GPUShaderStage.FRAGMENT,
          // Sampled between texels by the radial blur: the HDR target is rgba16float, filterable
          texture: { sampleType: 'float' },
        },
        {
          binding: 1,
          visibility: GPUShaderStage.FRAGMENT,
          buffer: { type: 'uniform' },
        },
        {
          binding: 2,
          visibility: GPUShaderStage.FRAGMENT,
          texture: { sampleType: 'float' },
        },
        {
          binding: 3,
          visibility: GPUShaderStage.FRAGMENT,
          sampler: { type: 'filtering' },
        },
      ],
    });

    this.pipeline = this.device.createRenderPipeline({
      label: 'tonemap_pipeline',
      layout: this.device.createPipelineLayout({
        label: 'tonemap_pipeline_layout',
        bindGroupLayouts: [this.bindGroupLayout],
      }),
      vertex: { module: shaderModule, entryPoint: 'vs_main' },
      fragment: {
        module: shaderModule,
        entryPoint: 'fs_main',
        targets: [{ format: this.outputFormat }],
      },
      primitive: { topology: 'triangle-list' },
    });

    return this.pipeline;
  }

  private ensureBindGroup(): GPUBindGroup {
    const input = this.targets.getInputTexture();
    const bloomView = this.targets.getBloomView();
    if (this.bindGroup && this.bindGroupInput === input && this.bindGroupBloomView === bloomView) {
      return this.bindGroup;
    }

    if (!this.settingsBuffer) {
      this.settingsBuffer = this.device.createBuffer({
        label: 'tonemap_settings',
        size: this.settingsData.byteLength,
        usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
      });
    }

    this.bindGroup = this.device.createBindGroup({
      label: 'tonemap_bind_group',
      layout: this.bindGroupLayout!,
      entries: [
        { binding: 0, resource: input.createView() },
        { binding: 1, resource: { buffer: this.settingsBuffer } },
        { binding: 2, resource: bloomView },
        { binding: 3, resource: this.linearClamp! },
      ],
    });
    this.bindGroupInput = input;
    this.bindGroupBloomView = bloomView;
    return this.bindGroup;
  }
}
