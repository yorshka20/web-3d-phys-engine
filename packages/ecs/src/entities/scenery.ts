import { mat4, vec3, type ReadonlyMat4 } from 'gl-matrix';
import { type BoxBounds, growByTransformedBox } from '@renderer/geometry/bounds';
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
  // Where each copy of the model's root sits in the world (column-major): every node of the
  // model is instanced once per placement, so a repeated piece (a ground tile, a rock) stays one
  // draw per primitive however many copies there are
  placements: readonly ReadonlyMat4[];
  // InstanceBatch.cameraClearance of every batch but the ground's: the set never hides what the
  // camera frames, and never cuts away what the figure stands on
  cameraClearance?: InstanceBatch['cameraClearance'];
  // What of the model is ground: surfaces figures stand and walk on
  ground?: SceneryGround;
}

// The ground of a scenery model: all of it, or the listed primitives of its meshes
export type SceneryGround = 'all' | readonly { mesh: number; primitive: number }[];

export function isSceneryGround(
  ground: SceneryGround | undefined,
  mesh: number,
  primitive: number,
): boolean {
  if (ground === 'all') return true;
  return ground?.some((entry) => entry.mesh === mesh && entry.primitive === primitive) ?? false;
}

/**
 * Adds a static glTF model — a room, a building, a set — as instance batches: one batch per
 * primitive of each mesh, one instance per node that references the mesh and placement.
 * Instance batches are shaded by the scene lighting (key light, environment IBL and probe), the
 * same lighting the characters stand in, and a mesh the document reuses across nodes is one draw.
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
  { assetId, placements, cameraClearance, ground }: SceneryProps,
): InstanceBatch[] {
  const placed = new Map<number, mat4[]>();
  for (const instance of model.instances) {
    if (instance.skinIndex !== undefined) continue;
    let list = placed.get(instance.meshIndex);
    if (!list) placed.set(instance.meshIndex, (list = []));
    for (const placement of placements) {
      list.push(mat4.multiply(mat4.create(), placement, instance.worldMatrix));
    }
  }

  const batches: InstanceBatch[] = [];
  for (const [meshIndex, matrices] of placed) {
    const data = instanceRecords(matrices);
    model.meshes[meshIndex].primitives.forEach((primitive, primitiveIndex) => {
      if (primitive.material.materialType !== 'gltf') return;
      const material = primitive.material as GLTFMaterial;
      batches.push({
        batchKey: `${entity.id}:m${meshIndex}p${primitiveIndex}`,
        bounds: instancedBounds(primitive.geometry.bounds, matrices),
        entityId: entity.numericId,
        assetId,
        geometryId: gltfGeometryId(assetId, meshIndex, primitiveIndex),
        geometryData: primitive.geometry,
        materialKey: material.materialKey,
        material,
        cameraClearance: isSceneryGround(ground, meshIndex, primitiveIndex)
          ? undefined
          : cameraClearance,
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
function instancedBounds(local: BoxBounds, matrices: readonly mat4[]): { min: Vec3; max: Vec3 } {
  const min = vec3.fromValues(Infinity, Infinity, Infinity);
  const max = vec3.fromValues(-Infinity, -Infinity, -Infinity);
  for (const m of matrices) growByTransformedBox(min, max, m, local);
  return { min, max };
}
