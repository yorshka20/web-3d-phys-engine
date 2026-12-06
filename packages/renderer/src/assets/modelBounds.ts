import type { GLTFModel } from './GltfModel';

/** An axis-aligned box in model space. */
export interface ModelBounds {
  min: [number, number, number];
  max: [number, number, number];
}

/**
 * The union of a model's primitives' bind-pose bounds, in model space. `excludeInstances`
 * leaves out mesh instances (by index into `model.instances`) whose geometry is not part of
 * the body, such as a mounted prop authored in its own node's frame. A mesh shared by an
 * excluded and a kept instance counts once, as kept.
 */
export function modelBounds(
  model: GLTFModel,
  excludeInstances: ReadonlySet<number> = new Set(),
): ModelBounds {
  const min: [number, number, number] = [Infinity, Infinity, Infinity];
  const max: [number, number, number] = [-Infinity, -Infinity, -Infinity];
  const meshes = new Set(
    model.instances.flatMap((instance, index) =>
      excludeInstances.has(index) ? [] : [instance.meshIndex],
    ),
  );
  for (const meshIndex of meshes) {
    for (const primitive of model.meshes[meshIndex].primitives) {
      const { min: pMin, max: pMax } = primitive.geometry.bounds;
      for (let axis = 0; axis < 3; axis++) {
        min[axis] = Math.min(min[axis], pMin[axis]);
        max[axis] = Math.max(max[axis], pMax[axis]);
      }
    }
  }
  return { min, max };
}
