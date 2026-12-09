// _scenes/, as hgrp-cook scenes writes it: static scenes drawn as instance batches. Everything is
// in the engine frame, in metres.

export const HGRP_SCENE_SCHEMA_VERSION = 1;

/** _scenes/index.json */
export interface HGRPSceneIndex {
  schemaVersion: number;
  scenes: { id: string; name: string; kind: string; file: string }[];
}

export interface HGRPSceneMaterial {
  name: string;
  /**
   * Files under _scenes/textures/: ORM is glTF's packing (occlusion, roughness, metallic); the
   * emission map's channels glow in `emission`'s colours.
   */
  textures: { baseColor?: string; normal?: string; orm?: string; emission?: string };
  /** Linear HDR colour per channel of the emission map; absent channels stay dark. */
  emission?: {
    red?: [number, number, number];
    green?: [number, number, number];
    blue?: [number, number, number];
    uvSet: 0 | 1;
    /** Multiplied by the surface's base colour. */
    albedo: boolean;
  };
  /** Linear RGBA. */
  baseColor: [number, number, number, number];
  metallic: number;
  roughness: number;
  occlusionStrength: number;
  normalScale: number;
  alpha: 'opaque' | 'mask' | 'blend';
  alphaCutoff: number;
  doubleSided: boolean;
}

/** Instances `first .. first + count` of the scene's instance file, all drawing one submesh. */
export interface HGRPSceneBatch {
  mesh: number;
  submesh: number;
  material: number;
  first: number;
  count: number;
}

/** _scenes/<id>/scene.json */
export interface HGRPScene {
  schemaVersion: number;
  id: string;
  name: string;
  kind: string;
  /** Where a figure enters the scene, and the degrees about +y it faces. */
  spawn: { position: [number, number, number]; yaw: number };
  bounds: { min: [number, number, number]; max: [number, number, number] };
  /** Geometry glbs under _scenes/: one primitive per submesh, no materials. */
  meshes: { file: string; submeshes: number }[];
  materials: HGRPSceneMaterial[];
  batches: HGRPSceneBatch[];
  /**
   * Float32 instance transforms under _scenes/: per instance the three affine rows of its
   * matrix (12 floats), in batch order.
   */
  instances: string;
}
