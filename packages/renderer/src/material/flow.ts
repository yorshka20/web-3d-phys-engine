/** A texture layer of a FlowMaterial travelling along the surface's V. */
export interface FlowLayer {
  texture?: string;
  /** V units per second, toward the texture's top (decreasing V) */
  speed: number;
  /** V between two repeats of the layer */
  spacing: number;
  /** How much the layer brightens the surface */
  intensity: number;
}

/**
 * An unlit, alpha-blended surface whose layers travel along its V: a conveyor belt as a
 * translucent band, a light sweep and arrows moving the way its items do. Drawn by instance
 * batches (InstanceStage) after the opaque ones, testing depth without writing it.
 */
export interface FlowMaterial {
  materialType: 'flow';
  materialKey: string;
  /** Linear RGB tint; alpha, the body's opacity */
  color: [number, number, number, number];
  /** R: the rims along the edges; G: the body's coverage. Sampled clamped */
  bodyTexture?: string;
  rimIntensity: number;
  sweep: FlowLayer;
  /** One cell of a row of equal square cells: R is the arrow */
  arrows: FlowLayer & { cell: number; columns: number };
  doubleSided: boolean;
}

// materials/FlowInstanced.wgsl FlowMaterial
export const FLOW_MATERIAL_FLOATS = 16;

export function packFlowMaterial(material: FlowMaterial, out: Float32Array): Float32Array {
  const { color, sweep, arrows } = material;
  out.set(color, 0);
  out.set([sweep.speed, sweep.spacing, sweep.intensity, material.rimIntensity], 4);
  out.set([arrows.speed, arrows.spacing, arrows.intensity, 0], 8);
  out.set([arrows.cell, arrows.columns, 0, 0], 12);
  return out;
}
