import { AlphaMode, BaseMaterial } from '../material/types';
import { HGRPMaterialDescriptor } from '../material/hgrp';
import { mat4 } from 'gl-matrix';
import { GeometryData } from '../geometry/GeometryFactory';
import type { GLTFClipObjects } from './clipObjects';
import type { GLTFClipParameter } from './clipParameters';
import type { FacialRig, GLTFFacialClip } from './facial/facial';
import type { HumanoidModelBinding } from './humanoid/binding';
import type { GLTFHumanoidClip } from './humanoid/clip';

// A glTF document material converted for rendering: either the standard PBR family or an
// externally-joined family (HGRP presets keyed by material name).
export type GLTFPrimitiveMaterial = GLTFMaterial | HGRPMaterialDescriptor;

// Minimal CPU-side representation for GLTF
export interface GLTFPrimitive {
  geometry: GeometryData; // interleaved vertices [pos, normal, uv]
  material: GLTFPrimitiveMaterial;
}

export interface GLTFMesh {
  // The document mesh's name: the one handle a consumer has to tell a character's parts apart
  // (the export names weapon meshes `S_wpn_*`), since primitives carry no identity of their own.
  name: string;
  primitives: GLTFPrimitive[];
  // Morph targets (only on a mesh that has them): the default weights (glTF mesh.weights, 0
  // where absent) and the targets' names when the document records them.
  weights?: Float32Array;
  targetNames?: string[];
}
// A glTF primitive may legally reference no material (glTF 2.0 §3.7.2.1), in which case the
// spec's default material applies. It is resolved here, once, rather than at every draw:
// materialKey is what every GPU-resource cache is keyed by, so the absence has to become one
// shared identity — a per-entity stand-in would allocate an identical bind group per entity.
// The factors are the spec defaults; note metallic and roughness are 1, not the 0/0.5 a
// hand-written placeholder tends to carry.
export const GLTF_DEFAULT_MATERIAL: GLTFMaterial = {
  baseColorFactor: [1, 1, 1, 1],
  metallicFactor: 1,
  roughnessFactor: 1,
  emissiveFactor: [0, 0, 0],
  alphaMode: 'opaque',
  alphaCutoff: 0.5,
  doubleSided: false,
  normalScale: 1,
  occlusionStrength: 1,
  materialType: 'gltf',
  customShaderId: 'gltf_material_shader',
  materialKey: 'gltf_default_material',
};

// One scene node that references a mesh, flattened at load time with its world transform
// baked in. Several instances may share one meshIndex (glTF mesh reuse across nodes), so
// consumers must treat meshes as shared data and carry the transform per instance.
export interface GLTFMeshInstance {
  meshIndex: number;
  worldMatrix: mat4;
  // Index into GLTFModel.skins. A skinned instance is posed entirely by its joint palette:
  // worldMatrix is identity for it (glTF 2.0 §3.7.3.2 ignores the node transform).
  skinIndex?: number;
  // The node referencing the mesh, as an index into GLTFModel.nodes (the document's node
  // order). A rigid instance of a posed model follows this node's posed world matrix instead
  // of worldMatrix, which is its bind-pose value: a weapon parented to an animated hand joint.
  node: number;
}

export interface GLTFMaterial extends BaseMaterial {
  // PBR metallic roughness workflow
  baseColorFactor: [number, number, number, number];
  baseColorTexture?: string;

  metallicFactor: number;
  roughnessFactor: number;
  metallicRoughnessTexture?: string; // R=unused G=roughness B=metallic

  normalTexture?: string;
  normalScale?: number;

  occlusionTexture?: string;
  occlusionStrength?: number;

  emissiveTexture?: string;
  emissiveFactor: [number, number, number];

  alphaMode: AlphaMode;
  alphaCutoff: number;
  doubleSided: boolean;

  materialType: 'gltf';

  // Stable identity of the source document material (glTF materials are document-level and
  // shared across primitives); keys material GPU-resource caches downstream.
  materialKey: string;
}

export interface GLTFModel {
  meshes: GLTFMesh[];
  instances: GLTFMeshInstance[]; // flattened default-scene nodes that carry a mesh
  // The scene graph, present only when the document is skinned or animated: posing needs the
  // node hierarchy alive, whereas a static model has its transforms flattened into instances.
  nodes?: GLTFNode[];
  roots?: number[]; // default-scene root node indices
  animations?: GLTFAnimation[];
  skins?: GLTFSkin[];
  // The character's Unity Avatar bound to this hierarchy (attachHumanoidRig), which lets a
  // humanoid clip's muscle curves be solved into this skeleton's joints at play time.
  humanoid?: HumanoidModelBinding;
  // The character's face rig bound to this hierarchy (attachFacialRig): the resting emotion,
  // the blink, and the ctrl offsets a face clip's weights drive.
  facial?: FacialRig;
}

// A node keeps its local transform as TRS rather than a matrix: animation channels drive
// translation/rotation/scale independently, and a matrix would have to be decomposed back.
export interface GLTFNode {
  name: string;
  translation: [number, number, number];
  rotation: [number, number, number, number]; // quaternion xyzw
  scale: [number, number, number];
  children: number[]; // child node indices
}

export interface GLTFSkin {
  joints: number[]; // joint node indices, in palette order
  inverseBindMatrices: Float32Array; // 16 floats per joint, palette order
}

export interface GLTFAnimationSampler {
  input: Float32Array; // keyframe times, seconds
  output: Float32Array; // keyframe values (3/4 floats per key, ×3 for CUBICSPLINE)
  interpolation: 'STEP' | 'LINEAR' | 'CUBICSPLINE';
}

export interface GLTFAnimationChannel {
  node: number;
  path: 'translation' | 'rotation' | 'scale' | 'weights';
  sampler: number; // index into GLTFAnimation.samplers
}

export interface GLTFAnimation {
  name: string;
  channels: GLTFAnimationChannel[];
  // Samplers are shared between channels in real documents, so they stay a separate list
  // instead of being inlined per channel.
  samplers: GLTFAnimationSampler[];
  duration: number; // seconds, max sampler input
  // A Unity humanoid clip's body: muscle/root/goal curves as channel-less samplers (from the
  // animation's extras.HGRP_humanoid), solved against the model's Avatar when played.
  humanoid?: GLTFHumanoidClip;
  // The face clip that accompanies this body clip (extras.HGRP_facial): ctrl weight curves on
  // their own timeline, layered on the face bones by the facial layer.
  facial?: GLTFFacialClip;
  // The Animator float parameters the clip drives (extras.HGRP_parameters: WeaponHide, …)
  parameters: GLTFClipParameter[];
  // Objects switched on and off and blend shape weights (extras.HGRP_activation /
  // HGRP_blendShapes)
  objects: GLTFClipObjects;
}
