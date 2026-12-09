import { CameraData, FrameData, InstanceBatch, InstanceRecords } from '@renderer/frame/types';
import type { GLTFMaterial } from '@renderer/assets/GltfModel';
import { mat4, vec3 } from 'gl-matrix';

import { BindGroupManager } from '../../core/BindGroupManager';
import { BufferManager } from '../../core/BufferManager';
import { Inject, ServiceTokens } from '../../core/decorators';
import { GPUPassTimer } from '../../core/GPUPassTimer';
import { MaterialBinder } from '../../core/MaterialBinder';
import { RenderPipelineCache, RenderPipelineRequest } from '../../core/pipeline/PipelineCache';
import {
  createGltfVertexBufferLayout,
  createMeshInstanceBufferLayout,
} from '../../core/pipeline/vertexLayouts';
import { persistent } from '../../core/resourceGraph';
import gltfTypesShader from '../../core/shaders/core/gltf_types.wgsl';
import sceneShadowInstancedShader from '../../core/shaders/passes/scene_shadow_instanced.wgsl';
import { BufferType } from '../../core/types';
import type { CullView } from '../compute/cull/InstanceCullStage';
import { GLTF_MATERIAL_LAYOUT_ID, InstanceStage } from '../instancing/InstanceStage';
import { sceneSettings, ShadowLookup } from '../sceneSettings';
import { CharacterShadowPass } from './CharacterShadowPass';

export interface SceneShadowTargets {
  getShadowView(): GPUTextureView;
  getShadowMapSize(): number;
  getShadowFormat(): GPUTextureFormat;
}

type CasterBatch = InstanceBatch & {
  material: GLTFMaterial;
  records: Extract<InstanceRecords, { kind: 'upload' | 'static' | 'culled' }>;
};

/**
 * Scene shadow pass
 *
 * Renders the key light's shadow over the near range of the camera, depth-only: the static
 * glTF instance batches (scenery) and the characters cast, and the Default Lit model
 * (lighting/default_lit.wgsl, lighting/scene_shadow.wgsl) receives it on its direct term.
 * Characters do not receive it: their shading keeps its own self-shadow (CharacterShadowPass),
 * whose map shares this one's texture as layer 0.
 *
 * The volume is the bounding sphere of the camera frustum's slice out to the shadow distance,
 * seen from the light, deepened toward the light by the caster reach so a roof above the view
 * still casts. A sphere keeps the map's world size fixed while the camera turns, and its center
 * moves in whole texels across the light's view plane, so the shadow edges hold still.
 */
export class SceneShadowPass {
  private readonly pipelines = new RenderPipelineCache(() => this.device);
  private shaderModule?: GPUShaderModule;
  private cameraBindGroup?: GPUBindGroup;
  private characterCameraBindGroup?: GPUBindGroup;

  readonly lightViewProj = mat4.create();
  private valid = false;
  // The volume's radius, world units: the scale its normal offset converts through
  private radius = 1;

  @Inject(ServiceTokens.WEBGPU_DEVICE) private accessor device!: GPUDevice;
  @Inject(ServiceTokens.GPU_PASS_TIMER) private accessor gpuPassTimer!: GPUPassTimer;
  @Inject(ServiceTokens.BIND_GROUP_MANAGER) private accessor bindGroupManager!: BindGroupManager;
  @Inject(ServiceTokens.BUFFER_MANAGER) private accessor bufferManager!: BufferManager;
  @Inject(ServiceTokens.MATERIAL_BINDER) private accessor materialBinder!: MaterialBinder;

  constructor(
    private readonly targets: SceneShadowTargets,
    private readonly characters: CharacterShadowPass,
    private readonly instanceStage: InstanceStage,
  ) {}

  /** What the shading looks the map up with (packSceneLighting) */
  lookup(): ShadowLookup {
    const size = this.targets.getShadowMapSize();
    const { strength, normalBias, depthBias } = sceneSettings.sceneShadow;
    return {
      lightViewProj: this.lightViewProj,
      params: [1 / size, 0, strength, this.valid ? 1 : 0],
      lookupOffsets: [
        (normalBias * 2 * this.radius) / size,
        depthBias * sceneSettings.worldUnitsPerMetre,
      ],
    };
  }

  async preload(frameData: FrameData): Promise<void> {
    await Promise.all(
      this.casters(frameData).map((batch) => {
        this.materialBinder.ensureMaterialBindings({ ...batch, material: batch.material });
        return this.pipelines.compile(this.pipelineRequest(this.cutout(batch)));
      }),
    );
  }

  /**
   * The light's view, which the cull sets' casters are culled against: valid once `prepare` has
   * fitted this frame's volume. A caster's size on the map is its world size over the texel's.
   */
  cullView(): CullView | undefined {
    if (!this.valid) return undefined;
    return {
      name: 'shadow',
      viewProj: this.lightViewProj,
      pixelScale: this.targets.getShadowMapSize() / (2 * this.radius),
    };
  }

  /** Fits the volume to this frame's camera and writes its light camera. */
  prepare(frameData: FrameData): void {
    this.valid = false;
    if (!sceneSettings.sceneShadow.enabled || this.casters(frameData).length === 0) return;

    const units = sceneSettings.worldUnitsPerMetre;
    const camera = frameData.scene.camera;
    const distance = Math.min(sceneSettings.sceneShadow.distance * units, camera.far);
    const { center, radius } = frustumSliceSphere(camera, distance);
    const size = this.targets.getShadowMapSize();

    // Snap the center to the map's texel grid in the light's own frame (rotation only)
    const toLight = vec3.normalize(vec3.create(), sceneSettings.lightDirection);
    const up: vec3 = Math.abs(toLight[1]) > 0.99 ? [0, 0, 1] : [0, 1, 0];
    const rotation = mat4.lookAt(mat4.create(), [0, 0, 0], vec3.negate(vec3.create(), toLight), up);
    const texel = (2 * radius) / size;
    const snapped = vec3.transformMat4(vec3.create(), center, rotation);
    snapped[0] = Math.round(snapped[0] / texel) * texel;
    snapped[1] = Math.round(snapped[1] / texel) * texel;
    vec3.transformMat4(snapped, snapped, mat4.transpose(mat4.create(), rotation));

    const reach = radius + sceneSettings.sceneShadow.casterReach * units;
    const eye = vec3.scaleAndAdd(vec3.create(), snapped, toLight, reach);
    const view = mat4.lookAt(mat4.create(), eye, snapped, up);
    const projection = mat4.orthoZO(
      mat4.create(),
      -radius,
      radius,
      -radius,
      radius,
      0,
      reach + radius,
    );
    mat4.multiply(this.lightViewProj, projection, view);
    this.radius = radius;
    this.valid = true;

    this.device.queue.writeBuffer(this.cameraBuffer(), 0, new Float32Array(this.lightViewProj));
  }

  execute(commandEncoder: GPUCommandEncoder, frameData: FrameData): void {
    if (!this.valid) return;

    const renderPass = commandEncoder.beginRenderPass({
      label: 'scene_shadow_pass',
      timestampWrites: this.gpuPassTimer.timestampWrites(commandEncoder, 'sceneShadow'),
      colorAttachments: [],
      depthStencilAttachment: {
        view: this.targets.getShadowView(),
        depthClearValue: 1.0,
        depthLoadOp: 'clear',
        depthStoreOp: 'store',
      },
    });

    renderPass.setBindGroup(0, this.ensureCameraBindGroup());
    let boundCutout: boolean | undefined;
    let boundMaterial: string | undefined;
    for (const batch of this.casters(frameData)) {
      const cutout = this.cutout(batch);
      if (cutout !== boundCutout) {
        renderPass.setPipeline(this.pipelines.get(this.pipelineRequest(cutout)));
        boundCutout = cutout;
      }
      if (batch.materialKey !== boundMaterial) {
        const bindings = this.materialBinder.ensureMaterialBindings({ ...batch });
        renderPass.setBindGroup(1, bindings.group2!);
        boundMaterial = batch.materialKey;
      }
      const { geometry, instances, instanceOffset, indirect } =
        this.instanceStage.casterBuffers(batch);
      renderPass.setVertexBuffer(0, geometry.vertexBuffer);
      renderPass.setVertexBuffer(1, instances, instanceOffset);
      renderPass.setIndexBuffer(geometry.indexBuffer, geometry.indexFormat);
      if (batch.records.kind === 'culled') {
        renderPass.drawIndexedIndirect(indirect!.buffer, indirect!.offset);
      } else {
        renderPass.drawIndexed(geometry.indexCount, batch.records.count);
      }
    }

    this.characterCameraBindGroup ??= this.characters.createCameraBindGroup(
      'scene_shadow_character_camera_bind_group',
      this.cameraBuffer(),
    );
    this.characters.encodeCasters(renderPass, frameData, this.characterCameraBindGroup);
    renderPass.end();
  }

  // The glTF batches whose records the CPU writes or a cull set holds. A stream's records and a
  // vertex animation's pose exist only once the forward pass draws them, and see-through and
  // unlit batches cast nothing.
  private casters(frameData: FrameData): CasterBatch[] {
    return frameData.instances.filter(
      (batch): batch is CasterBatch =>
        batch.material.materialType === 'gltf' &&
        batch.records.kind !== 'stream' &&
        (batch.records.kind === 'culled' || batch.records.count > 0) &&
        batch.vat === undefined &&
        batch.ghost === undefined,
    );
  }

  private cutout(batch: CasterBatch): boolean {
    return batch.material.alphaMode === 'mask';
  }

  private cameraBuffer(): GPUBuffer {
    return this.bufferManager.createCustomBuffer(persistent('scene_shadow_camera'), {
      type: BufferType.UNIFORM,
      size: 64,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    });
  }

  private cameraLayout(): GPUBindGroupLayout {
    return this.bindGroupManager.createBindGroupLayout(persistent('scene_shadow_camera_layout'), {
      entries: [{ binding: 0, visibility: GPUShaderStage.VERTEX, buffer: { type: 'uniform' } }],
      label: 'scene_shadow_camera_layout',
    });
  }

  private ensureCameraBindGroup(): GPUBindGroup {
    this.cameraBindGroup ??= this.device.createBindGroup({
      label: 'scene_shadow_camera_bind_group',
      layout: this.cameraLayout(),
      entries: [{ binding: 0, resource: { buffer: this.cameraBuffer() } }],
    });
    return this.cameraBindGroup;
  }

  private pipelineRequest(cutout: boolean): RenderPipelineRequest {
    return {
      key: cutout ? 'cutout' : 'solid',
      describe: () => this.describePipeline(cutout),
    };
  }

  private describePipeline(cutout: boolean): GPURenderPipelineDescriptor {
    const materialLayout = this.bindGroupManager.getBindGroupLayout(GLTF_MATERIAL_LAYOUT_ID);
    if (!materialLayout) {
      throw new Error('glTF material bind group layout not found for the scene shadow pipeline');
    }
    this.shaderModule ??= this.device.createShaderModule({
      label: 'scene_shadow_instanced_shader',
      code: `${gltfTypesShader}\n${sceneShadowInstancedShader}`,
    });
    const label = `scene_shadow_instanced${cutout ? '_cutout' : ''}`;
    return {
      label: `${label}_pipeline`,
      layout: this.device.createPipelineLayout({
        label: `${label}_pipeline_layout`,
        bindGroupLayouts: cutout ? [this.cameraLayout(), materialLayout] : [this.cameraLayout()],
      }),
      vertex: {
        module: this.shaderModule,
        entryPoint: 'vs_main',
        buffers: [createGltfVertexBufferLayout(), createMeshInstanceBufferLayout()],
      },
      fragment: cutout
        ? { module: this.shaderModule, entryPoint: 'fs_cutout', targets: [] }
        : undefined,
      // Both faces cast: a set's walls and drapes are often single-sided planes seen from
      // either side by the light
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

/**
 * The bounding sphere of the camera frustum between its near plane and `distance`: centered on
 * the view axis where it is equidistant from the near and far corners (clamped to the far
 * plane), so the sphere is no larger than the slice needs.
 */
function frustumSliceSphere(
  camera: CameraData,
  distance: number,
): { center: vec3; radius: number } {
  const near = Math.min(camera.near, distance);
  const tanY = Math.tan(((camera.fov ?? 60) * Math.PI) / 360);
  const k2 = tanY * tanY * (1 + camera.aspect * camera.aspect);
  const depth = Math.min(((distance + near) / 2) * (1 + k2), distance);
  const radius = Math.hypot(distance - depth, distance * Math.sqrt(k2));
  const center = vec3.scaleAndAdd(
    vec3.create(),
    camera.position as vec3,
    camera.forward as vec3,
    depth,
  );
  return { center, radius };
}
