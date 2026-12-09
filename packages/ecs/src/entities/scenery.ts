import { mat4, vec3, type ReadonlyMat4 } from 'gl-matrix';
import { gltfGeometryId, type GLTFMaterial, type GLTFModel } from '@renderer/assets/GltfModel';
import { MESH_INSTANCE, MESH_INSTANCE_FLOATS, type InstanceBatch } from '@renderer/frame/types';
import type { Vec3 } from '@renderer/types/base';
import { assetRegistry } from '@renderer/webGPU/core/AssetRegistry';
import { InstanceRenderComponent } from '../components/rendering/InstanceRenderComponent';
import type { Entity } from '../core/ecs/Entity';
import type { World } from '../core/ecs/World';

export interface SceneryProps {
  label: string;
  // A registered glTF asset
  assetId: string;
  // Where the model's root sits in the world (column-major)
  placement: ReadonlyMat4;
  // InstanceBatch.cameraClearance of every batch: the set never hides what the camera frames
  cameraClearance?: InstanceBatch['cameraClearance'];
}

/**
 * Adds a static glTF model — a room, a building, a set — as instance batches: one batch per
 * primitive of each mesh, one instance per node that references the mesh. Instance batches are
 * shaded by the scene lighting (key light, environment IBL and probe), the same lighting the
 * characters stand in, and a mesh the document reuses across nodes is one draw.
 *
 * Skinned meshes and primitives whose material belongs to a material family are left out: a
 * scenery model is static PBR.
 */
export function createScenery(world: World, props: SceneryProps): Entity {
  const entity = world.createEntity('object');
  entity.setLabel(props.label);
  const model = assetRegistry.getAssetData(props.assetId) as GLTFModel | undefined;
  if (!model) throw new Error(`[scenery] ${props.assetId} is not a registered glTF model`);
  entity.addComponent(
    world.createComponent(InstanceRenderComponent, {
      batches: sceneryBatches(entity, model, props),
      assets: [props.assetId],
    }),
  );
  world.addEntity(entity);
  return entity;
}

function sceneryBatches(
  entity: Entity,
  model: GLTFModel,
  { assetId, placement, cameraClearance }: SceneryProps,
): InstanceBatch[] {
  const placed = new Map<number, mat4[]>();
  for (const instance of model.instances) {
    if (instance.skinIndex !== undefined) continue;
    const world = mat4.multiply(mat4.create(), placement, instance.worldMatrix);
    const list = placed.get(instance.meshIndex);
    if (list) list.push(world);
    else placed.set(instance.meshIndex, [world]);
  }

  const batches: InstanceBatch[] = [];
  for (const [meshIndex, matrices] of placed) {
    const data = instanceRecords(matrices);
    model.meshes[meshIndex].primitives.forEach((primitive, primitiveIndex) => {
      if (primitive.material.materialType !== 'gltf') return;
      const material = primitive.material as GLTFMaterial;
      batches.push({
        batchKey: `${entity.id}:m${meshIndex}p${primitiveIndex}`,
        bounds: worldBounds(primitive.geometry.bounds, matrices),
        entityId: entity.numericId,
        assetId,
        geometryId: gltfGeometryId(assetId, meshIndex, primitiveIndex),
        geometryData: primitive.geometry,
        materialKey: material.materialKey,
        material,
        cameraClearance,
        records: { kind: 'static', count: matrices.length, data },
      });
    });
  }
  return batches;
}

// MESH_INSTANCE records: the affine rows of each matrix (gl-matrix is column-major), no atlas cell
function instanceRecords(matrices: readonly mat4[]): Float32Array {
  const data = new Float32Array(matrices.length * MESH_INSTANCE_FLOATS);
  matrices.forEach((m, i) => {
    const o = i * MESH_INSTANCE_FLOATS;
    data.set([m[0], m[4], m[8], m[12]], o + MESH_INSTANCE.row0);
    data.set([m[1], m[5], m[9], m[13]], o + MESH_INSTANCE.row1);
    data.set([m[2], m[6], m[10], m[14]], o + MESH_INSTANCE.row2);
    data.set([-1, 0, 0, 0], o + MESH_INSTANCE.params);
  });
  return data;
}

// The world-space box around a primitive's local box under every instance matrix
function worldBounds(
  local: { min: Vec3; max: Vec3 },
  matrices: readonly mat4[],
): { min: Vec3; max: Vec3 } {
  const min: Vec3 = [Infinity, Infinity, Infinity];
  const max: Vec3 = [-Infinity, -Infinity, -Infinity];
  const corner = vec3.create();
  for (const m of matrices) {
    for (let i = 0; i < 8; i++) {
      vec3.set(
        corner,
        i & 1 ? local.max[0] : local.min[0],
        i & 2 ? local.max[1] : local.min[1],
        i & 4 ? local.max[2] : local.min[2],
      );
      vec3.transformMat4(corner, corner, m);
      for (let a = 0; a < 3; a++) {
        min[a] = Math.min(min[a], corner[a]);
        max[a] = Math.max(max[a], corner[a]);
      }
    }
  }
  return { min, max };
}
