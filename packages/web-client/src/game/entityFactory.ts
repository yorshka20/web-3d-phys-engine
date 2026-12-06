import { Transform3DComponent } from '@ecs/components/physics/Transform3DComponent';
import { Mesh3DComponent } from '@ecs/components/physics/mesh/Mesh3DComponent';
import { ActiveCameraTag } from '@ecs/components/rendering/camera/ActiveCameraTag';
import { Camera3DComponent } from '@ecs/components/rendering/camera/Camera3DComponent';
import { CameraControlComponent } from '@ecs/components/rendering/camera/CameraControlComponent';
import { MaterialComponent } from '@ecs/components/rendering/render/MaterialComponent';
import { MeshRenderComponent } from '@ecs/components/rendering/render/MeshRenderComponent';
import { World } from '@ecs/core/ecs/World';
import { Vec3 } from '@ecs/types/types';
import { AnyMesh3DShapeDescriptor } from '@renderer/geometry/types';
import { rgba } from '@ecs/utils/color';

export type SpawnableType = 'cube' | 'sphere' | 'cylinder' | 'cone' | 'torus' | 'capsule';

export interface SpawnConfig {
  type: SpawnableType;
  color: string;
  scale: number;
  metallic: number;
  roughness: number;
}

export const DEFAULT_SPAWN_CONFIG: SpawnConfig = {
  type: 'cube',
  color: '#ff6b6b',
  scale: 1,
  metallic: 0,
  roughness: 0.5,
};

function getActiveCamera(world: World) {
  const cameras = world.getEntitiesByCondition(
    (e) =>
      e.hasComponent(ActiveCameraTag.componentName) &&
      e.hasComponent(Camera3DComponent.componentName),
  );
  return cameras[0];
}

// Spawn position == orbit target (same point the CameraTargetIndicator sits at).
export function computeSpawnPosition(world: World): Vec3 {
  const camera = getActiveCamera(world);
  if (!camera) return [0, 1, 0];

  const control = camera.getComponent<CameraControlComponent>(CameraControlComponent.componentName);
  const orbitTarget = control?.getOrbitConfig()?.target;
  if (orbitTarget) return [orbitTarget[0], orbitTarget[1], orbitTarget[2]];

  const cam = camera.getComponent<Camera3DComponent>(Camera3DComponent.componentName);
  return cam ? [cam.target[0], cam.target[1], cam.target[2]] : [0, 1, 0];
}

let spawnCounter = 0;

export function spawnEntity(world: World, config: SpawnConfig) {
  const position = computeSpawnPosition(world);
  const entity = world.createEntity('object');
  entity.setLabel(`spawned_${config.type}_${++spawnCounter}`);

  const descriptor = { type: config.type, params: {} } as AnyMesh3DShapeDescriptor;
  entity.addComponent(world.createComponent(Mesh3DComponent, { descriptor }));
  entity.addComponent(
    world.createComponent(Transform3DComponent, {
      position,
      rotation: [0, 0, 0],
      scale: [config.scale, config.scale, config.scale],
    }),
  );
  entity.addComponent(world.createComponent(MeshRenderComponent, {}));
  entity.addComponent(
    world.createComponent(MaterialComponent, {
      material: {
        albedo: rgba(config.color),
        metallic: config.metallic,
        roughness: config.roughness,
        emissive: rgba('#000000'),
        emissiveIntensity: 0,
        materialType: 'normal' as const,
      },
    }),
  );

  world.addEntity(entity);
  return entity;
}
