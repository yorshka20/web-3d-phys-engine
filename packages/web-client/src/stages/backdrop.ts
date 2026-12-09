import { ColliderComponent } from '@ecs/components/physics/ColliderComponent';
import { Transform3DComponent } from '@ecs/components/physics/Transform3DComponent';
import { Mesh3DComponent } from '@ecs/components/physics/mesh/Mesh3DComponent';
import { MaterialComponent } from '@ecs/components/rendering/render/MaterialComponent';
import { MeshRenderComponent } from '@ecs/components/rendering/render/MeshRenderComponent';
import { Entity } from '@ecs/core/ecs/Entity';
import { World } from '@ecs/core/ecs/World';
import { rgba } from '@ecs/utils/color';
import { sceneSettings } from '@renderer/webGPU/renderer/sceneSettings';

// The floor every stage stands on: one large plane (y = -1 unless a stage moves it) with the
// checkerboard shader, whose colors, cell size and rim fade are its declared params, so an edit
// shows on the next frame. The floor fades into the clear color, so it has no visible edge against the
// backdrop; re-apply after changing either.

export type FloorMode = 'checker' | 'solid' | 'hidden';

export const floorSettings = {
  mode: 'checker' as FloorMode,
  // Linear light, like the clear color
  colorA: [0.045, 0.045, 0.048] as [number, number, number],
  colorB: [0.032, 0.032, 0.035] as [number, number, number],
  // World units
  cellSize: 4,
  // World xz of a cell corner
  offset: [0, 0] as [number, number],
  // The plane's height and its side, world units
  height: -1,
  size: 400,
  // Radial fade into the clear color, world units from the origin
  fadeStart: 12,
  fadeEnd: 40,
};

// The plane's mesh is built at its base size; `size` scales it
const FLOOR_MESH_SIZE = 400;
// World units below the floor plane its collision slab reaches
const FLOOR_THICKNESS = 4;

let floorTransform: Transform3DComponent | undefined;
let floorRender: MeshRenderComponent | undefined;
let floorMaterial: MaterialComponent | undefined;
let floorCollider: ColliderComponent | undefined;

export function createFloor(world: World): Entity {
  const plane = world.createEntity('object');
  plane.setLabel('plane');
  plane.addComponent(
    world.createComponent(Mesh3DComponent, {
      descriptor: {
        type: 'plane',
        params: { sx: FLOOR_MESH_SIZE, sy: FLOOR_MESH_SIZE, nx: 1, ny: 1, direction: 'y' },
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
  // A slab under the plane: what figures stand on wherever no scenery covers the floor
  plane.addComponent(
    world.createComponent(ColliderComponent, {
      shape3D: { kind: 'box', center: [0, -FLOOR_THICKNESS / 2, 0], halfExtents: [0, 0, 0] },
    }),
  );
  floorTransform = plane.tryGetComponent(Transform3DComponent);
  floorCollider = plane.tryGetComponent(ColliderComponent);
  floorRender = plane.tryGetComponent(MeshRenderComponent);
  floorMaterial = plane.tryGetComponent(MaterialComponent);
  world.addEntity(plane);
  applyFloorSettings();
  return plane;
}

/** Push floorSettings onto the floor; call after editing them. */
export function applyFloorSettings(): void {
  if (!floorTransform || !floorRender || !floorMaterial || !floorCollider) return;
  const { mode, colorA, colorB, cellSize, offset, height, size, fadeStart, fadeEnd } =
    floorSettings;
  floorTransform.setPosition([0, height, 0]);
  floorTransform.setScale([size / FLOOR_MESH_SIZE, 1, size / FLOOR_MESH_SIZE]);
  floorRender.visible = mode !== 'hidden';
  floorCollider.enabled = mode !== 'hidden';
  if (floorCollider.shape3D?.kind === 'box' && floorCollider.shape3D.halfExtents[0] !== size / 2) {
    floorCollider.shape3D = {
      kind: 'box',
      center: [0, -FLOOR_THICKNESS / 2, 0],
      halfExtents: [size / 2, FLOOR_THICKNESS / 2, size / 2],
    };
  }
  floorMaterial.material.shaderParams = {
    cellSize,
    offset: [...offset],
    colorA: [...colorA],
    colorB: mode === 'solid' ? [...colorA] : [...colorB],
    fadeColor: [...sceneSettings.clearColor],
    fadeStart,
    fadeEnd,
  };
}
