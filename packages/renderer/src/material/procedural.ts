import { type ParamLayout, packParams, paramLayout } from '../params/layout';
import type { ParamSchema, ParamValues } from '../params/schema';

/**
 * The shapes a procedural material draws, each a WGSL fragment (shaders/procedural/shapes/)
 * that a permutation of the procedural instanced shader includes.
 */
export const PROCEDURAL_SHAPES = ['leaf', 'snowflake'] as const;
export type ProceduralShape = (typeof PROCEDURAL_SHAPES)[number];

const unit = (value: number) =>
  ({ type: 'f32', default: value, min: 0, max: 1, step: 0.01 }) as const;

// How every shape's surface takes light
const SURFACE = {
  roughness: unit(0.6),
  // Fraction of the light behind the surface that shows through it
  transmission: unit(0.5),
} as const satisfies ParamSchema;

/**
 * Each shape's parameters (colours linear): the WGSL struct `ProceduralMaterial` its shader
 * permutation reads as `material.<name>` is generated from them, and so is the packing.
 */
export const PROCEDURAL_SHAPE_PARAMS = {
  leaf: {
    // Each leaf takes one of these by its seed, mottled toward the next
    palette: {
      type: 'palette',
      max: 6,
      default: [
        [0.12, 0.25, 0.03],
        [0.42, 0.3, 0.03],
      ],
    },
    // What the dry blotches and edges turn to
    dryColor: { type: 'color', default: [0.22, 0.07, 0.02] },
    ...SURFACE,
    teeth: unit(0.5),
    lobes: unit(0.3),
    // Curl, cup and twist of the blade
    curl: unit(0.7),
    dryness: unit(0.6),
  },
  snowflake: {
    color: { type: 'color', default: [0.82, 0.86, 0.92] },
    rimColor: { type: 'color', default: [0.62, 0.7, 0.82] },
    ridgeColor: { type: 'color', default: [0.95, 0.97, 1] },
    ...SURFACE,
    branches: unit(0.8),
    plate: unit(0.5),
    thickness: unit(0.5),
  },
} as const satisfies Record<ProceduralShape, ParamSchema>;

export type ProceduralParams<K extends ProceduralShape> = ParamValues<
  (typeof PROCEDURAL_SHAPE_PARAMS)[K]
>;

interface ProceduralMaterialOf<K extends ProceduralShape> {
  materialType: 'procedural';
  materialKey: string;
  shape: K;
  // Over the shape's declared defaults; edits show on the next frame
  params: Partial<ProceduralParams<K>>;
  doubleSided: true;
}

/**
 * A surface whose outline, relief and colour are computed in the shader from each instance's
 * seed (MESH_INSTANCE params.x, an integer): one batch draws any number of different leaves or
 * snowflakes from no texture. Drawn on the grid of `createGltfGrid` (the xz plane, facing +y,
 * texcoord 0 u along x), lit by the scene's Default Lit model plus light let through from
 * behind, alpha-tested and double sided. params.zw, when set, tint the instance
 * (encodeInstanceEmission's packing).
 */
export type ProceduralMaterial = {
  [K in ProceduralShape]: ProceduralMaterialOf<K>;
}[ProceduralShape];

/** The WGSL struct of a shape's parameters. */
export const PROCEDURAL_MATERIAL_STRUCT = 'ProceduralMaterial';

const LAYOUTS = Object.fromEntries(
  PROCEDURAL_SHAPES.map((shape) => [shape, paramLayout(PROCEDURAL_SHAPE_PARAMS[shape])]),
) as Record<ProceduralShape, ParamLayout>;

export function proceduralMaterialLayout(shape: ProceduralShape): ParamLayout {
  return LAYOUTS[shape];
}

/** The largest of the shapes' blocks, in bytes: a scratch buffer of it packs any of them. */
export const PROCEDURAL_MATERIAL_MAX_BYTES = Math.max(
  ...PROCEDURAL_SHAPES.map((shape) => LAYOUTS[shape].byteSize),
);

export function packProceduralMaterial(
  material: ProceduralMaterial,
  out: ArrayBuffer,
): ArrayBuffer {
  return packParams(LAYOUTS[material.shape], material.params, out);
}

/** The shader of a procedural material's shape. */
export function proceduralShaderId(shape: ProceduralShape): string {
  return `procedural_instanced+${shape}`;
}

/** The scene shadow caster of a procedural material's shape. */
export function proceduralShadowShaderId(shape: ProceduralShape): string {
  return `scene_shadow_procedural+${shape}`;
}
