import { GeometryData, VertexFormat } from '@renderer/geometry/GeometryFactory';
import {
  AlphaMode,
  FaceCulling,
  MaterialPipelineFacts,
  materialFaceCulling,
  TransparentBlendMode,
} from '../../../material/types';
import {
  hgrpDepthWriteProperty,
  HGRPMaterialDescriptor,
  HGRPStencilRole,
  hgrpFixedDepthCompare,
  hgrpStencilRole,
} from '../../../material/hgrp/descriptor';
import { hgrpFurPrepass } from '../../../material/hgrp/params';
import { mat4, vec3 } from 'gl-matrix';
import { GeometryCacheItem } from '../types';

export interface GeometryInstance {
  geometry: GeometryCacheItem;
  transform: mat4;
  scale: vec3;
  position: vec3;
  rotation: vec3;
  mvpBuffer: GPUBuffer;
  mvpBindGroup: GPUBindGroup;
}

/**
 * Render purpose - determines the main rendering goal and pipeline configuration
 */
export type RenderPurpose =
  | 'opaque'
  | 'transparent'
  | 'wireframe'
  | 'shadow'
  | 'ui'
  | 'postprocess';

/**
 * Compute purpose - determines the compute shader usage
 */
export type ComputePurpose =
  | 'particle_system'
  | 'physics_simulation'
  | 'post_processing'
  | 'data_processing'
  | 'custom';

/**
 * Bind Group Layout Order - defines the fixed order of bind groups in pipeline layout
 * This ensures consistent resource indexing across all shaders
 */
export enum BindGroupLayoutOrder {
  TIME = 0, // Group 0: Time uniforms (per-frame changes)
  MVP = 1, // Group 1: MVP matrices (camera changes)
  TEXTURE = 2, // Group 2: Texture resources (material type changes)
  MATERIAL = 3, // Group 3: Material uniforms (per-object changes)
  LIGHTING = 4, // Group 4: Lighting uniforms (optional)
  COMPUTE_DATA = 5, // Group 5: Compute data buffers (for compute shaders)
  CUSTOM = 6, // Group 6+: Custom bind groups (optional)
}

export enum BindGroupLayoutName {
  TIME = 'timeBindGroupLayout',
  MVP = 'mvpBindGroupLayout',
  TEXTURE = 'textureBindGroupLayout',
  MATERIAL = 'materialBindGroupLayout',
  LIGHTING = 'lightingBindGroupLayout',
  COMPUTE_DATA = 'computeDataBindGroupLayout',
}

/**
 * Bind Group Layout Configuration
 */
export interface BindGroupLayoutConfig {
  order: BindGroupLayoutOrder;
  name: string;
  description: string;
  isRequired: boolean;
  visibility: GPUShaderStageFlags;
  entries: GPUBindGroupLayoutEntry[];
}

/**
 * Semantic Pipeline Key - ECS system level
 * High-level semantic characteristics that affect rendering strategy
 */
export interface SemanticPipelineKey {
  // Render pass type (affects overall rendering strategy)
  renderPass: 'opaque' | 'transparent' | 'wireframe' | 'shadow';

  // Material characteristics (business layer concerns)
  alphaMode: AlphaMode;
  cullMode: FaceCulling;
  // Depth write of the draw. Opaque materials write; blend materials that still write depth
  // carry the material's own ZWrite state (_ZWrite, the value the authored forward pass binds —
  // its inspector toggle _TransparentDepthWrite usually sets it, but the fur shells override
  // it); the opaque fur's main draw writes none, its coverage pre-draw already did
  // (material/hgrp hgrpFurPrepass).
  depthWrite: boolean;
  // Depth test of the draw. A blend material's is its own ZTest state (_ZTest, a Unity
  // CompareFunction): the asset set's transparent materials carry LessEqual, which the fur shells
  // need — pushed in clip xy only, they sit at the root surface's depth and pass over one
  // another by draw order. Opaque materials keep 'less': their Equal pairs with a prepass this
  // renderer does not reuse (DepthPrepass) — except the opaque fur, whose coverage pre-draw is
  // encoded into the forward pass's own depth, so its main draw tests Equal.
  depthCompare: GPUCompareFunction;
  // How a blend material combines with the framebuffer (material/types.ts): straight alpha,
  // premultiplied (HGRP's effect shaders ask for One/OneMinusSrcAlpha — rendered as straight
  // they darken by a second factor of alpha) or multiply (the overlay-shadow shells). Only
  // meaningful when alphaMode is 'blend'.
  blendMode: TransparentBlendMode;
  // The HGRP stencil role of the draw (material/hgrp hgrpStencilRole): stamp its group, yield
  // to the eye group, or gate on it. Expressed here because it is pipeline state; the
  // reference value is pass state the encoder sets per draw.
  stencil: HGRPStencilRole;

  // Vertex format (affects shader compilation)
  vertexFormat: VertexFormat; // simple=position, full=position+normal+uv, colored=position+color

  // Texture usage (affects shader variants)
  hasTextures: boolean;

  // Geometry type
  primitiveType: 'triangle' | 'line';

  // Custom shader support
  customShaderId?: string; // ID of custom shader to use

  // Vertex attributes (bit flags for actual vertex data)
  vertexAttributes?: number; // Optional for backward compatibility
}

/**
 * GPU Pipeline Key - WebGPU renderer internal
 * Direct mapping to WebGPU states and shader compilation parameters
 */
export type GpuBlendState =
  | 'replace'
  | 'alpha-blend'
  | 'alpha-blend-premultiplied'
  | 'multiply'
  | 'additive'
  | 'alpha-to-coverage';

export interface GpuPipelineKey {
  // Direct WebGPU state mapping
  blendState: GpuBlendState;
  cullMode: 'none' | 'front' | 'back';
  topology: 'triangle-list' | 'line-list';
  depthWrite: boolean;
  depthTest: boolean;
  depthCompare: GPUCompareFunction;
  stencil: HGRPStencilRole;

  // Shader compilation parameters
  vertexAttributes: number; // Bitmask: POSITION|NORMAL|UV|COLOR
  shaderDefines: string[]; // ['HAS_TEXTURES', 'USE_VERTEX_COLORS']
  customShaderId?: string; // Custom shader ID for specialized rendering
}

/**
 * Compute Pipeline Key - WebGPU compute shader specific
 * Defines compute shader characteristics and resource requirements
 */
export interface ComputePipelineKey {
  // Compute shader identification
  customShaderId: string; // Required for compute shaders

  // Shader compilation parameters
  shaderDefines: string[]; // ['ENABLE_PARTICLE_SYSTEM', 'USE_DOUBLE_PRECISION']

  // Compute workgroup configuration
  workgroupSize: [number, number, number]; // [x, y, z] workgroup dimensions

  // Resource requirements
  requiredBindGroups: BindGroupLayoutOrder[]; // Which bind groups are needed
}

/**
 * Pipeline descriptor for creating WebGPU render pipelines
 */
export interface PipelineDescriptor {
  shaderModule: {
    vertex: GPUShaderModule;
    fragment: GPUShaderModule;
  };
  vertexState: {
    entryPoint: string;
    buffers: GPUVertexBufferLayout[];
    constants?: Record<string, number>;
  };
  fragmentState: {
    entryPoint: string;
    targets: GPUColorTargetState[];
    constants?: Record<string, number>;
  };
  primitiveState: {
    topology: GPUPrimitiveTopology;
    stripIndexFormat?: GPUIndexFormat;
    frontFace?: GPUFrontFace;
    cullMode?: GPUCullMode;
  };
  depthStencilState?: GPUDepthStencilState;
  multisampleState?: GPUMultisampleState;
  layout: GPUPipelineLayout;
  label?: string;
}

/**
 * Compute pipeline descriptor for creating WebGPU compute pipelines
 */
export interface ComputePipelineDescriptor {
  shaderModule: GPUShaderModule;
  computeState: {
    entryPoint: string;
    constants?: Record<string, number>;
  };
  layout: GPUPipelineLayout;
  label?: string;
}

/**
 * Pipeline cache entry
 */
export interface PipelineCacheEntry {
  pipeline: GPURenderPipeline;
  descriptor: PipelineDescriptor;
  lastUsed: number;
  useCount: number;
}

/**
 * Compute pipeline cache entry
 */
export interface ComputePipelineCacheEntry {
  pipeline: GPUComputePipeline;
  descriptor: ComputePipelineDescriptor;
  lastUsed: number;
  useCount: number;
}

/**
 * Pipeline creation options
 */
export interface PipelineCreationOptions {
  // Shader configuration
  vertexShaderPath?: string;
  fragmentShaderPath?: string;
  shaderDefines?: Record<string, string | number | boolean>;

  // Vertex format configuration
  vertexFormat: 'simple' | 'full';

  // Render state overrides
  depthTest?: boolean;
  depthWrite?: boolean;
  depthCompare?: GPUCompareFunction;
  cullMode?: GPUCullMode;
  frontFace?: GPUFrontFace;

  // Blend state
  blendEnabled?: boolean;
  blendColor?: GPUBlendComponent;
  blendAlpha?: GPUBlendComponent;

  // Custom pipeline layout
  customLayout?: GPUPipelineLayout;

  // Bind group layouts (for automatic layout generation)
  bindGroupLayouts?: GPUBindGroupLayout[];
}

/**
 * Compute pipeline creation options
 */
export interface ComputePipelineCreationOptions {
  purpose?: ComputePurpose;

  // Shader configuration
  shaderDefines?: Record<string, string | number | boolean>;

  // Workgroup configuration
  workgroupSize?: [number, number, number];

  // Resource requirements
  requiredBindGroups?: BindGroupLayoutOrder[];

  // Custom pipeline layout
  customLayout?: GPUPipelineLayout;

  // Bind group layouts (for automatic layout generation)
  bindGroupLayouts?: GPUBindGroupLayout[];
}

function materialFloat(material: MaterialPipelineFacts, key: string): number | undefined {
  return 'floats' in material
    ? (material as { floats: Record<string, number> }).floats[key]
    : undefined;
}

// Unity's CompareFunction enum, the value space of a material's _ZTest. 'less' stands in for
// Disabled and for a material that carries no _ZTest (a non-Unity blend material).
const UNITY_COMPARE_FUNCTION: Record<number, GPUCompareFunction> = {
  1: 'never',
  2: 'less',
  3: 'equal',
  4: 'less-equal',
  5: 'greater',
  6: 'not-equal',
  7: 'greater-equal',
  8: 'always',
};

function unityCompareFunction(value: number | undefined): GPUCompareFunction {
  return (value !== undefined && UNITY_COMPARE_FUNCTION[value]) || 'less';
}

/**
 * Generate semantic pipeline key from material and geometry data
 * High-level semantic characteristics for ECS system
 */
export function generateSemanticPipelineKey(
  material: MaterialPipelineFacts,
  geometry: GeometryData,
  options: Partial<PipelineCreationOptions> = {},
): SemanticPipelineKey {
  return {
    renderPass: determineRenderPass(material, options),
    alphaMode: material.alphaMode || 'opaque',
    cullMode: materialFaceCulling(material),
    depthWrite: determineDepthWrite(material),
    depthCompare: determineDepthCompare(material),
    blendMode: material.alphaMode === 'blend' ? (material.blendMode ?? 'straight') : 'straight',
    stencil:
      material.materialType === 'hgrp'
        ? hgrpStencilRole(material as HGRPMaterialDescriptor)
        : 'none',
    hasTextures: hasAnyTexture(material),
    primitiveType: determinePrimitiveType(geometry, options),
    vertexFormat: geometry.vertexFormat,
    customShaderId: material.customShaderId,
    // Use actual vertex attributes from geometry data if available
    vertexAttributes: geometry.vertexAttributes,
  };
}

/**
 * Generate semantic cache key from semantic pipeline key
 */
export function generateSemanticCacheKey(key: SemanticPipelineKey): string {
  const keys = [
    key.renderPass,
    key.alphaMode,
    key.cullMode,
    key.depthWrite,
    key.depthCompare,
    key.blendMode,
    key.stencil,
    key.vertexFormat,
    key.hasTextures,
    key.primitiveType,
    key.customShaderId,
  ];
  return keys.join('_');
}

/**
 * Generate GPU cache key from GPU pipeline key
 */
export function generateGpuCacheKey(key: GpuPipelineKey): string {
  const defines = key.shaderDefines.sort().join(',');
  const keys = [
    key.blendState,
    key.cullMode,
    key.topology,
    key.depthWrite,
    key.depthTest,
    key.depthCompare,
    key.stencil,
    key.vertexAttributes,
    defines,
    key.customShaderId || 'default',
  ];
  return keys.join('_');
}

/**
 * Convert semantic pipeline key to GPU pipeline key
 */
export function convertToGpuPipelineKey(semanticKey: SemanticPipelineKey): GpuPipelineKey {
  return {
    blendState: determineBlendState(semanticKey),
    cullMode: determineCullMode(semanticKey),
    topology: determineTopology(semanticKey),
    depthWrite: semanticKey.depthWrite,
    depthTest: determineDepthTest(semanticKey),
    depthCompare: semanticKey.depthCompare,
    stencil: semanticKey.stencil,
    vertexAttributes: semanticKey.vertexAttributes ?? determineVertexAttributes(semanticKey),
    shaderDefines: generateShaderDefines(semanticKey),
    customShaderId: semanticKey.customShaderId,
  };
}

/**
 * Check if material has any textures
 */
function hasAnyTexture(material: MaterialPipelineFacts): boolean {
  return !!(
    material.albedoTexture ||
    material.normalTexture ||
    material.metallicRoughnessTexture ||
    material.emissiveTexture
  );
}

/**
 * Determine render purpose from material properties
 */
export function determineRenderPurpose(material: MaterialPipelineFacts): RenderPurpose {
  if (material.alphaMode === 'blend') {
    return 'transparent';
  } else if (material.alphaMode === 'mask') {
    return 'opaque'; // Alpha mask is handled in shader
  } else {
    return 'opaque';
  }
}

/**
 * Determine render pass from material and options
 */
function determineRenderPass(
  material: MaterialPipelineFacts,
  options: Partial<PipelineCreationOptions> = {},
): 'opaque' | 'transparent' | 'wireframe' | 'shadow' {
  // Check for wireframe mode
  if (options.shaderDefines?.WIREFRAME_MODE) {
    return 'wireframe';
  }

  // Check for shadow mode
  if (options.shaderDefines?.SHADOW_MAP_MODE) {
    return 'shadow';
  }

  // Check alpha mode
  if (material.alphaMode === 'blend') {
    return 'transparent';
  }

  return 'opaque';
}

/**
 * Determine primitive type from geometry and options
 */
function determinePrimitiveType(
  geometry: GeometryData,
  options: Partial<PipelineCreationOptions> = {},
): 'triangle' | 'line' {
  // Check if wireframe mode is requested
  if (options.shaderDefines?.WIREFRAME_MODE) {
    return 'line';
  }

  // Use primitive type from geometry data
  if (geometry.primitiveType === 'line-list' || geometry.primitiveType === 'line-strip') {
    return 'line';
  }

  // Default to triangle for most geometry
  return 'triangle';
}

/**
 * Determine blend state from semantic key
 */
function determineBlendState(semanticKey: SemanticPipelineKey): GpuBlendState {
  if (semanticKey.alphaMode === 'blend') {
    switch (semanticKey.blendMode) {
      case 'premultiplied':
        return 'alpha-blend-premultiplied';
      case 'multiply':
        return 'multiply';
      case 'additive':
        return 'additive';
      default:
        return 'alpha-blend';
    }
  } else if (semanticKey.alphaMode === 'mask') {
    return 'alpha-to-coverage';
  }
  return 'replace';
}

/**
 * Determine cull mode from semantic key
 */
function determineCullMode(semanticKey: SemanticPipelineKey): 'none' | 'front' | 'back' {
  if (semanticKey.renderPass === 'wireframe' || semanticKey.vertexFormat === 'pmx') {
    return 'none';
  }

  return semanticKey.cullMode;
}

/**
 * Determine topology from semantic key
 */
function determineTopology(semanticKey: SemanticPipelineKey): 'triangle-list' | 'line-list' {
  return semanticKey.primitiveType === 'line' ? 'line-list' : 'triangle-list';
}

function isFurPrepassed(material: MaterialPipelineFacts): boolean {
  return material.materialType === 'hgrp' && hgrpFurPrepass(material as HGRPMaterialDescriptor);
}

function determineDepthWrite(material: MaterialPipelineFacts): boolean {
  if (material.alphaMode === 'blend') {
    const property =
      material.materialType === 'hgrp'
        ? hgrpDepthWriteProperty((material as HGRPMaterialDescriptor).variant)
        : '_ZWrite';
    return materialFloat(material, property) === 1;
  }
  return !isFurPrepassed(material);
}

function determineDepthCompare(material: MaterialPipelineFacts): GPUCompareFunction {
  const fixed =
    material.materialType === 'hgrp'
      ? hgrpFixedDepthCompare((material as HGRPMaterialDescriptor).variant)
      : undefined;
  if (fixed) {
    return fixed;
  }
  if (material.alphaMode === 'blend') {
    return unityCompareFunction(materialFloat(material, '_ZTest'));
  }
  return isFurPrepassed(material) ? 'equal' : 'less';
}

/**
 * Determine depth test from semantic key
 */
function determineDepthTest(semanticKey: SemanticPipelineKey): boolean {
  return semanticKey.renderPass !== 'wireframe';
}

/**
 * Determine vertex attributes from semantic key
 */
function determineVertexAttributes(semanticKey: SemanticPipelineKey): number {
  let attributes = 0x01; // POSITION

  // Use switch-case to determine vertex attributes based on vertex format
  switch (semanticKey.vertexFormat) {
    case 'full':
      attributes |= 0x02; // NORMAL
      attributes |= 0x04; // UV
      break;
    case 'colored':
      attributes |= 0x08; // COLOR
      break;
    case 'pmx':
      // PMX format: position + normal + uv + skinIndices + skinWeights
      attributes |= 0x02; // NORMAL
      attributes |= 0x04; // UV
      attributes |= 0x10; // SKINNING (skinIndices + skinWeights)
      attributes |= 0x20; // EDGE_RATIO
      break;
    case 'gltf':
      // GLTF format: position + optional attributes based on actual data
      // For GLTF, we need to use the actual vertex attributes from the geometry data
      // This will be handled by the pipeline creation logic that has access to the geometry data
      // For now, set a minimal set that most GLTF models have
      attributes |= 0x02; // NORMAL (most GLTF models have normals)
      attributes |= 0x04; // UV0 (most GLTF models have UV coordinates)
      break;
    // No additional attributes for 'simple' or unknown formats
  }

  return attributes;
}

/**
 * Generate shader defines from semantic key
 */
function generateShaderDefines(semanticKey: SemanticPipelineKey): string[] {
  const defines: string[] = [];

  // Alpha mode defines
  defines.push(`ALPHA_MODE_${semanticKey.alphaMode.toUpperCase()}`);

  // Texture defines
  if (semanticKey.hasTextures) {
    defines.push('HAS_TEXTURES');
  }

  // Primitive type defines
  defines.push(`PRIMITIVE_TYPE_${semanticKey.primitiveType.toUpperCase()}`);

  // Double-sided define
  if (semanticKey.cullMode === 'none') {
    defines.push('DOUBLE_SIDED');
  }

  // Render pass defines
  defines.push(`RENDER_PASS_${semanticKey.renderPass.toUpperCase()}`);

  return defines;
}

/**
 * Generate compute pipeline key from compute purpose and options
 */
export function generateComputePipelineKey(
  purpose: ComputePurpose,
  customShaderId: string,
  options: Partial<ComputePipelineCreationOptions> = {},
): ComputePipelineKey {
  return {
    customShaderId,
    shaderDefines: generateComputeShaderDefines(purpose, options),
    workgroupSize: options.workgroupSize || [1, 1, 1],
    requiredBindGroups: options.requiredBindGroups || determineRequiredBindGroups(purpose),
  };
}

/**
 * Generate compute cache key from compute pipeline key
 */
export function generateComputeCacheKey(key: ComputePipelineKey): string {
  const defines = key.shaderDefines.sort().join(',');
  const workgroup = key.workgroupSize.join('x');
  const bindGroups = key.requiredBindGroups.join(',');

  return [key.customShaderId, defines, workgroup, bindGroups].join('_');
}

/**
 * Generate shader defines for compute shaders
 */
function generateComputeShaderDefines(
  purpose: ComputePurpose,
  options: Partial<ComputePipelineCreationOptions> = {},
): string[] {
  const defines: string[] = [];

  // Custom defines from options
  if (options.shaderDefines) {
    Object.entries(options.shaderDefines).forEach(([key, value]) => {
      if (typeof value === 'boolean') {
        if (value) defines.push(key.toUpperCase());
      } else if (typeof value === 'number') {
        defines.push(`${key.toUpperCase()}_${value}`);
      } else {
        defines.push(`${key.toUpperCase()}_${value.toString().toUpperCase()}`);
      }
    });
  }

  return defines;
}

/**
 * Determine required bind groups for compute purpose
 */
function determineRequiredBindGroups(purpose: ComputePurpose): BindGroupLayoutOrder[] {
  const groups: BindGroupLayoutOrder[] = [];

  // All compute shaders typically need time uniforms
  groups.push(BindGroupLayoutOrder.TIME);

  // Add purpose-specific bind groups
  switch (purpose) {
    case 'particle_system':
      groups.push(BindGroupLayoutOrder.COMPUTE_DATA);
      break;
    case 'physics_simulation':
      groups.push(BindGroupLayoutOrder.COMPUTE_DATA);
      break;
    case 'post_processing':
      groups.push(BindGroupLayoutOrder.TEXTURE);
      groups.push(BindGroupLayoutOrder.COMPUTE_DATA);
      break;
    case 'data_processing':
      groups.push(BindGroupLayoutOrder.COMPUTE_DATA);
      break;
    case 'custom':
      // Custom shaders define their own requirements
      break;
  }

  return groups;
}

/**
 * How a missing pipeline is built: 'sync' (createRenderPipeline) for a frame that draws with
 * it now, 'async' (createRenderPipelineAsync) for a preload, whose compile must not stall the
 * frames presenting meanwhile.
 */
export type PipelineCompile = 'sync' | 'async';
