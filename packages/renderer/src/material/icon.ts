/**
 * A square icon cell of the batch's atlas (the instance's cell, MESH_INSTANCE params.x) on a
 * rounded backing plate: unlit, alpha-blended, drawn on the unit quad of `createGltfQuad`.
 * `camera` turns the quad to face the view about the instance's position; `up` lays it in the
 * instance's ground plane, its top toward the instance's +z.
 */
export interface IconMaterial {
  materialType: 'icon';
  materialKey: string;
  facing: 'camera' | 'up';
  /** Edge of the quad, metres, before the instance's scale */
  size: number;
  /** The plate's margin around the icon, a fraction of the quad's edge */
  padding: number;
  /** Linear RGB and opacity of the plate; opacity 0 draws the icon alone */
  backing: [number, number, number, number];
  /** Corner radius of the plate, a fraction of the quad's edge */
  cornerRadius: number;
  /** A camera-facing quad turns its back as often as its front */
  doubleSided: true;
}

// materials/IconInstanced.wgsl IconMaterial
export const ICON_MATERIAL_FLOATS = 8;

export function packIconMaterial(material: IconMaterial, out: Float32Array): Float32Array {
  out.set(material.backing, 0);
  out.set(
    [material.size, material.padding, material.cornerRadius, material.facing === 'camera' ? 1 : 0],
    4,
  );
  return out;
}
