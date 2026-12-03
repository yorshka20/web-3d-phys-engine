import { Mesh3DComponent } from '../../components/physics/mesh/Mesh3DComponent';
import type { SkeletonComponent } from '../../components/rendering/SkeletonComponent';
import { Entity } from '@ecs/core/ecs/Entity';
import { GLTFMeshInstance, GLTFModel } from '@renderer/assets/GltfModel';
import { mat4 } from 'gl-matrix';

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
