import { Mesh3DComponent } from '../../components/physics/mesh/Mesh3DComponent';
import type { SkeletonComponent } from '../../components/rendering/SkeletonComponent';
import { Entity } from '@ecs/core/ecs/Entity';
import { GLTFMeshInstance, GLTFModel } from '@renderer/assets/GltfModel';
import { type Box, jointBoxes } from '@renderer/assets/skinBounds';
import type { GeometryData } from '@renderer/geometry/GeometryFactory';
import { mat4, vec3 } from 'gl-matrix';

/** The glTF model an entity's mesh resolves to, once its asset is loaded. */
export function resolveGLTFModel(entity: Entity): GLTFModel | undefined {
  const mesh = entity.getComponent<Mesh3DComponent>(Mesh3DComponent.componentName);
  if (!mesh || mesh.descriptor.type !== 'gltf') {
    return undefined;
  }
  return mesh.resolveAsset<'gltf'>()?.rawData as GLTFModel | undefined;
}

/**
 * Where a mesh instance of an entity's model is drawn: the entity's world transform composed
 * with the instance's node — posed by the entity's skeleton when it has one, a rigid instance
 * following its node (a weapon on an animated hand joint), else the node's bind-pose matrix.
 */
export function gltfInstanceWorldMatrix(
  out: mat4,
  entityWorld: mat4,
  instance: GLTFMeshInstance,
  skeleton: SkeletonComponent | undefined,
): mat4 {
  const posedNode =
    instance.skinIndex === undefined && skeleton?.worldMatrices
      ? skeleton.worldMatrices.subarray(instance.node * 16, instance.node * 16 + 16)
      : undefined;
  return mat4.multiply(out, entityWorld, (posedNode as unknown as mat4) ?? instance.worldMatrix);
}

const scratchMatrix = mat4.create();
const scratchCorner = vec3.create();

// Grows `min`/`max` by the box carried by `matrix`
function growByBox(min: vec3, max: vec3, matrix: mat4, box: ArrayLike<number>): void {
  for (let c = 0; c < 8; c++) {
    vec3.set(scratchCorner, box[c & 1 ? 3 : 0], box[c & 2 ? 4 : 1], box[c & 4 ? 5 : 2]);
    vec3.transformMat4(scratchCorner, scratchCorner, matrix);
    vec3.min(min, min, scratchCorner);
    vec3.max(max, max, scratchCorner);
  }
}

/**
 * Grows `min`/`max` (world space) by where a primitive of a mesh instance stands now: a rigid
 * instance's bounds placed as gltfInstanceWorldMatrix places it, a skinned one's as its posed
 * joints carry its vertices (skinBounds.jointBoxes) — not its bind pose, which a joint that
 * has moved (a weapon thrown, a spear planted) leaves far behind.
 */
export function growByInstanceBounds(
  min: vec3,
  max: vec3,
  entityWorld: mat4,
  instance: GLTFMeshInstance,
  geometry: GeometryData,
  skeleton: SkeletonComponent | undefined,
): void {
  const palette =
    instance.skinIndex === undefined ? undefined : skeleton?.palettes[instance.skinIndex];
  if (!palette) {
    gltfInstanceWorldMatrix(scratchMatrix, entityWorld, instance, skeleton);
    const { min: lo, max: hi } = geometry.bounds;
    growByBox(min, max, scratchMatrix, [lo[0], lo[1], lo[2], hi[0], hi[1], hi[2]]);
    return;
  }
  for (const [joint, box] of jointBoxes(geometry) as ReadonlyMap<number, Box>) {
    const jointMatrix = palette.subarray(joint * 16, joint * 16 + 16) as unknown as mat4;
    mat4.multiply(scratchMatrix, entityWorld, jointMatrix);
    growByBox(min, max, scratchMatrix, box);
  }
}
