import { Mesh3DComponent } from '../../components/physics/mesh/Mesh3DComponent';
import type { SkeletonComponent } from '../../components/rendering/SkeletonComponent';
import { Entity } from '@ecs/core/ecs/Entity';
import { GLTFMeshInstance, GLTFModel } from '@renderer/assets/GltfModel';
import { jointBoxes } from '@renderer/assets/skinBounds';
import { growByTransformedBox } from '@renderer/geometry/bounds';
import type { GeometryData } from '@renderer/geometry/GeometryFactory';
import { mat4At } from '@animation/math';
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
      ? mat4At(scratchNode, skeleton.worldMatrices, instance.node * 16)
      : undefined;
  return mat4.multiply(out, entityWorld, posedNode ?? instance.worldMatrix);
}

const scratchNode = mat4.create();
const scratchMatrix = mat4.create();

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
    growByTransformedBox(min, max, scratchMatrix, geometry.bounds);
    return;
  }
  for (const [joint, box] of jointBoxes(geometry)) {
    mat4.multiply(scratchMatrix, entityWorld, mat4At(scratchNode, palette, joint * 16));
    growByTransformedBox(min, max, scratchMatrix, box);
  }
}
