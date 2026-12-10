/**
 * The shapes a procedural material draws, each a WGSL fragment (shaders/procedural/shapes/)
 * that a permutation of the procedural instanced shader includes.
 */
export const PROCEDURAL_SHAPES = ['leaf', 'snowflake'] as const;
export type ProceduralShape = (typeof PROCEDURAL_SHAPES)[number];

/**
 * A surface whose outline, relief and colour are computed in the shader from each instance's
 * seed (MESH_INSTANCE params.x, an integer): one batch draws any number of different leaves or
 * snowflakes from no texture. Drawn on the grid of `createGltfGrid` (the xz plane, facing +y,
 * texcoord 0 u along x), lit by the scene's Default Lit model plus light let through from
 * behind, alpha-tested and double sided. params.zw, when set, tint the instance
 * (encodeInstanceEmission's packing).
 */
export interface ProceduralMaterial {
  materialType: 'procedural';
  materialKey: string;
  shape: ProceduralShape;
  /** Linear RGB palette the shape picks each instance's colours from */
  colors: [[number, number, number], [number, number, number], [number, number, number]];
  roughness: number;
  /** Fraction of the light behind the surface that shows through it, 0..1 */
  transmission: number;
  /** The shape's own controls, each 0..1 (see the shape's fragment) */
  detail: [number, number, number, number];
  doubleSided: true;
}

// shaders/core/procedural_types.wgsl ProceduralMaterial
export const PROCEDURAL_MATERIAL_FLOATS = 20;

export function packProceduralMaterial(
  material: ProceduralMaterial,
  out: Float32Array,
): Float32Array {
  material.colors.forEach((color, i) => out.set([color[0], color[1], color[2], 0], 4 * i));
  out.set([material.roughness, material.transmission, 0, 0], 12);
  out.set(material.detail, 16);
  return out;
}

/** The shader of a procedural material's shape. */
export function proceduralShaderId(shape: ProceduralShape): string {
  return `procedural_instanced+${shape}`;
}

/** The scene shadow caster of a procedural material's shape. */
export function proceduralShadowShaderId(shape: ProceduralShape): string {
  return `scene_shadow_procedural+${shape}`;
}
