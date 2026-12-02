import { Mesh3DComponent } from '../../components/physics/mesh/Mesh3DComponent';
import { Entity } from '@ecs/core/ecs/Entity';
import { GLTFModel } from '@renderer/assets/GltfModel';

/** The glTF model an entity's mesh resolves to, once its asset is loaded. */
export function resolveGLTFModel(entity: Entity): GLTFModel | undefined {
  const mesh = entity.getComponent<Mesh3DComponent>(Mesh3DComponent.componentName);
  if (!mesh || mesh.descriptor.type !== 'gltf') {
    return undefined;
  }
  return mesh.resolveAsset<'gltf'>()?.rawData as GLTFModel | undefined;
}
