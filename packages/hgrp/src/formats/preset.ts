import type { UnitySamplerState } from '@renderer/webGPU/core/TextureManager';

// Shape of preset.json produced by hgrp-cook material-preset (schemaVersion 1).
export interface HGRPPresetMaterial {
  shader: string; // e.g. 'HGRP/CharacterNPR_Skin'
  textures: Record<string, string>; // HGRP slot name -> texture filename
  // HGRP slot name -> the slot's texture's own sampler state (Texture2D m_TextureSettings)
  samplers?: Record<string, UnitySamplerState>;
  floats: Record<string, number>;
  ints: Record<string, number>;
  colors: Record<string, number[]>; // rgba tuples
  // The material object's own render state as the export carries it: the shader keywords the
  // material compiles in, its custom render queue, the passes it disables and its tag map. Carried
  // for the record — the engine derives the same facts from the gates and _SurfaceType.
  keywords?: string[];
  renderQueue?: number;
  disabledPasses?: string[];
  tags?: Record<string, string>;
}

export interface HGRPPreset {
  schemaVersion: number;
  character: string;
  // The rig's head joint, by node name: the object frame of the materials that shade in the
  // head's frame (hgrpResolveObjectFrame). Absent for a model without a head.
  headJoint?: string;
  materials: Record<string, HGRPPresetMaterial>;
}
