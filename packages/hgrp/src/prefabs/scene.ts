import { mat4, type ReadonlyMat4 } from 'gl-matrix';
import type { SceneryPiece } from '@ecs/entities/scenery';
import { gltfGeometryId, type GLTFMaterial, type GLTFModel } from '@renderer/assets/GltfModel';
import { AssetLoader } from '@renderer/webGPU/core/AssetLoader';
import { assetRegistry } from '@renderer/webGPU/core/AssetRegistry';
import type { HGRPAssetSet } from '../assets/assetSet';
import {
  HGRP_SCENE_SCHEMA_VERSION,
  type HGRPScene,
  type HGRPSceneIndex,
  type HGRPSceneMaterial,
} from '../formats/scene';

const ROOT = '_scenes/';
const RERUN = 'hgrp-cook convert --scenes-only';
const ROW_FLOATS = 12;

/** The scenes an asset set publishes; none when it has no scene index. */
export async function readHGRPSceneList(set: HGRPAssetSet): Promise<HGRPSceneIndex['scenes']> {
  if (!set.file(`${ROOT}index.json`)) return [];
  const index = await set.json<HGRPSceneIndex>(
    `${ROOT}index.json`,
    HGRP_SCENE_SCHEMA_VERSION,
    RERUN,
  );
  return index.scenes;
}

export interface HGRPLoadedScene {
  readonly scene: HGRPScene;
  /** Every registered asset the pieces draw from: hold them while the pieces are drawn. */
  readonly assets: string[];
  /** One piece per batch, its instances placed by the scene's `placement` (scene metres → world). */
  readonly pieces: SceneryPiece[];
}

/**
 * A published scene, loaded and ready to draw: its meshes and textures registered (shared with
 * any other scene that uses them), each batch a scenery piece shaded as glTF PBR (base color,
 * normal, ORM, alpha test or blend, double-sided).
 */
export async function loadHGRPScene(
  set: HGRPAssetSet,
  file: string,
  placement: (scene: HGRPScene) => ReadonlyMat4,
): Promise<HGRPLoadedScene> {
  const scene = await set.json<HGRPScene>(`${ROOT}${file}`, HGRP_SCENE_SCHEMA_VERSION, RERUN);
  const toWorld = placement(scene);
  const source = (path: string) => {
    const found = set.file(`${ROOT}${path}`);
    if (!found) throw new Error(`[hgrp] the asset set does not publish ${ROOT}${path}`);
    return found;
  };
  const assets = new Set<string>();

  const textureIds = new Map<string, Promise<string>>();
  const texture = (path: string | undefined): Promise<string | undefined> => {
    if (path === undefined) return Promise.resolve(undefined);
    let id = textureIds.get(path);
    if (!id) {
      const assetId = `scene:${path}`;
      id = AssetLoader.loadTexture(source(`textures/${path}`), assetId).then(() => assetId);
      textureIds.set(path, id);
    }
    return id.then((assetId) => (assets.add(assetId), assetId));
  };

  const [rows, models, materials] = await Promise.all([
    source(scene.instances)
      .read()
      // A copy: the bytes may sit in a pack at an offset Float32Array cannot view
      .then((bytes) => new Float32Array(bytes.slice().buffer)),
    Promise.all(
      scene.meshes.map(async ({ file: meshFile }) => {
        const assetId = `scene:${meshFile}`;
        if (!assetRegistry.getAssetDescriptor(assetId)) {
          await AssetLoader.loadGLB(source(meshFile), assetId);
        }
        assets.add(assetId);
        return { assetId, model: assetRegistry.getAssetData(assetId) as GLTFModel };
      }),
    ),
    Promise.all(
      scene.materials.map((material, index) =>
        sceneMaterial(material, `scene:${scene.id}:${index}`, texture),
      ),
    ),
  ]);

  const pieces = scene.batches.map((batch, index): SceneryPiece => {
    const { assetId, model } = models[batch.mesh];
    const primitive = model.meshes[0]?.primitives[batch.submesh];
    if (!primitive) {
      throw new Error(`[hgrp] scene ${scene.id}: ${assetId} has no submesh ${batch.submesh}`);
    }
    const matrices: mat4[] = [];
    for (let i = batch.first; i < batch.first + batch.count; i++) {
      const r = rows.subarray(i * ROW_FLOATS, (i + 1) * ROW_FLOATS);
      // prettier-ignore
      const local = mat4.fromValues(
        r[0], r[4], r[8], 0,
        r[1], r[5], r[9], 0,
        r[2], r[6], r[10], 0,
        r[3], r[7], r[11], 1,
      );
      matrices.push(mat4.multiply(local, toWorld, local));
    }
    return {
      key: `b${index}`,
      assetId,
      geometryId: gltfGeometryId(assetId, 0, batch.submesh),
      geometryData: primitive.geometry,
      material: materials[batch.material],
      matrices,
      emission: emissionOf(scene.materials[batch.material]),
    };
  });
  return { scene, assets: [...assets], pieces };
}

function emissionOf({ emission }: HGRPSceneMaterial): SceneryPiece['emission'] {
  if (!emission) return undefined;
  return {
    batch: {
      uvSet: emission.uvSet,
      green: emission.green,
      blue: emission.blue,
      albedo: emission.albedo,
      ignoreExposure: false,
    },
    red: emission.red,
  };
}

async function sceneMaterial(
  material: HGRPSceneMaterial,
  materialKey: string,
  texture: (path: string | undefined) => Promise<string | undefined>,
): Promise<GLTFMaterial> {
  const [baseColor, normal, orm, emission] = await Promise.all([
    texture(material.textures.baseColor),
    texture(material.textures.normal),
    texture(material.textures.orm),
    texture(material.textures.emission),
  ]);
  return {
    materialType: 'gltf',
    materialKey,
    baseColorFactor: material.baseColor,
    baseColorTexture: baseColor,
    metallicFactor: material.metallic,
    roughnessFactor: material.roughness,
    metallicRoughnessTexture: orm,
    occlusionTexture: orm,
    occlusionStrength: material.occlusionStrength,
    normalTexture: normal,
    normalScale: material.normalScale,
    // The emission map glows through the batch's emission, not the plain emissive term
    emissiveTexture: emission,
    emissiveFactor: [0, 0, 0],
    alphaMode: material.alpha,
    // The shader tests alpha whenever the cutoff is above zero
    alphaCutoff: material.alpha === 'mask' ? material.alphaCutoff : 0,
    doubleSided: material.doubleSided,
  };
}
