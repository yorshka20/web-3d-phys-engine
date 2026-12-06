import { Transform3DComponent } from '@ecs/components/physics/Transform3DComponent';
import { Mesh3DComponent } from '@ecs/components/physics/mesh/Mesh3DComponent';
import { MaterialComponent } from '@ecs/components/rendering/render/MaterialComponent';
import { MeshRenderComponent } from '@ecs/components/rendering/render/MeshRenderComponent';
import { Entity } from '@ecs/core/ecs/Entity';
import { World } from '@ecs/core/ecs/World';
import { rgba } from '@ecs/utils/color';
import { sceneSettings } from '@renderer/webGPU/renderer/sceneSettings';

// The floor every stage stands on: one large plane at y = -1 with the checkerboard shader,
// whose colors, cell size and rim fade are its declared params, so an edit shows on the next
// frame. The floor fades into the clear color, so it has no visible edge against the
// backdrop; re-apply after changing either.

export type FloorMode = 'checker' | 'solid' | 'hidden';

export const floorSettings = {
  mode: 'checker' as FloorMode,
  // Linear light, like the clear color
  colorA: [0.045, 0.045, 0.048] as [number, number, number],
  colorB: [0.032, 0.032, 0.035] as [number, number, number],
  // World units
  cellSize: 4,
  // Radial fade into the clear color, world units from the origin
  fadeStart: 12,
  fadeEnd: 40,
};

let floorRender: MeshRenderComponent | undefined;
let floorMaterial: MaterialComponent | undefined;

export function createFloor(world: World): Entity {
  const plane = world.createEntity('object');
  plane.setLabel('plane');
  plane.addComponent(
    world.createComponent(Mesh3DComponent, {
      descriptor: {
        type: 'plane',
        params: { sx: 400, sy: 400, nx: 1, ny: 1, direction: 'y' },
      },
    }),
  );
  plane.addComponent(world.createComponent(Transform3DComponent, { position: [0, -1, 0] }));
  plane.addComponent(world.createComponent(MeshRenderComponent, {}));
  plane.addComponent(
    world.createComponent(MaterialComponent, {
      material: {
        albedo: rgba('#000000'),
        metallic: 0,
        roughness: 0.5,
        emissive: rgba('#000000'),
        emissiveIntensity: 0,
        customShaderId: 'checkerboard_shader',
        shaderParams: {},
        materialType: 'normal' as const,
      },
    }),
  );
  floorRender = plane.tryGetComponent(MeshRenderComponent);
  floorMaterial = plane.tryGetComponent(MaterialComponent);
  world.addEntity(plane);
  applyFloorSettings();
  return plane;
}

/** Push floorSettings onto the floor; call after editing them. */
export function applyFloorSettings(): void {
  if (!floorRender || !floorMaterial) return;
  const { mode, colorA, colorB, cellSize, fadeStart, fadeEnd } = floorSettings;
  floorRender.visible = mode !== 'hidden';
  floorMaterial.material.shaderParams = {
    cellSize,
    colorA: [...colorA],
    colorB: mode === 'solid' ? [...colorA] : [...colorB],
    fadeColor: [...sceneSettings.clearColor],
    fadeStart,
    fadeEnd,
  };
}
