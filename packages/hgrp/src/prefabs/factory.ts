import type { FactoryRules } from '@factory/rules';
import type { FactoryMeshPart, FactoryVisuals } from '@ecs/components/factory/FactoryComponent';
import type { GLTFMaterial, GLTFModel } from '@renderer/assets/GltfModel';
import type { InstanceAtlas, InstanceMaterial } from '@renderer/frame/types';
import type { FlowMaterial } from '@renderer/material/flow';
import type { IconMaterial } from '@renderer/material/icon';
import { createGltfQuad } from '@renderer/geometry/gltfQuad';
import { isCompressedTexture } from '@renderer/assets/ktx2/types';
import { AssetLoader } from '@renderer/webGPU/core/AssetLoader';
import { assetRegistry } from '@renderer/webGPU/core/AssetRegistry';
import type { HGRPAssetSet } from '../assets/assetSet';
import {
  HGRP_FACTORY_SCHEMA_VERSION,
  type HGRPFactoryCatalog,
  type HGRPFactoryMaterial,
} from '../formats/factory';
import { readFactoryRules } from '../readers/factory';

const ROOT = '_factory/';

const BELT_LOOK = { opacity: 0.35, rim: 2, sweep: 1, arrows: 2 };

// Items ride the belts as their icons lying on the belt; a crafter's recipe shows as its
// product's icon on a plate turned to the camera
const CARGO_ICON: Omit<IconMaterial, 'materialKey'> = {
  materialType: 'icon',
  facing: 'up',
  size: 0.6,
  padding: 0,
  backing: [0, 0, 0, 0],
  cornerRadius: 0,
  doubleSided: true,
};
const RECIPE_ICON: Omit<IconMaterial, 'materialKey'> = {
  materialType: 'icon',
  facing: 'camera',
  size: 1.2,
  padding: 0.14,
  backing: [0.035, 0.04, 0.05, 0.85],
  cornerRadius: 0.18,
  doubleSided: true,
};
// Above the belt's surface, so the icon is not lost in it
const CARGO_HEIGHT = 0.12;

export interface HGRPFactory {
  readonly catalog: HGRPFactoryCatalog;
  readonly rules: FactoryRules;
  readonly visuals: FactoryVisuals;
}

/**
 * The factory of an asset set: its rules, and the models of every building the rules place,
 * the belt pieces and the item icons, loaded and ready to draw.
 *
 * The lit materials are read as glTF PBR: base color, normal, the ORM map (occlusion,
 * roughness, metallic), alpha test. The belts' are flow materials: unlit, translucent, their
 * sweep and arrows travelling along the belt. Emission is the factory material module's
 * (design factory §5) and stays off here.
 */
export async function loadHGRPFactory(set: HGRPAssetSet): Promise<HGRPFactory> {
  const catalog = await set.json<HGRPFactoryCatalog>(
    `${ROOT}factory.json`,
    HGRP_FACTORY_SCHEMA_VERSION,
    'hgrp-cook convert --factory-only',
  );
  const rules = readFactoryRules(catalog);
  const loader = new FactoryLoader(set, catalog);

  const atlas = await loader.atlas();
  const [buildings, straight, left, right] = await Promise.all([
    Promise.all(
      [...rules.buildings.values()].map(async (def) => {
        const building = catalog.buildings[def.id];
        const hasPorts = def.inputs.length > 0 || def.outputs.length > 0;
        const base = building.base && (hasPorts ? building.base.logistic : building.base.plain);
        const units = base ? [building.unit, base] : [building.unit];
        const parts = (await Promise.all(units.map((unit) => loader.unit(unit)))).flat();
        return [def.id, parts] as const;
      }),
    ),
    loader.unit(catalog.belt.pieces.straight),
    loader.unit(catalog.belt.pieces.left),
    loader.unit(catalog.belt.pieces.right),
  ]);
  // The quad and the icon materials live as long as the atlas they draw from
  const icon = (key: string, look: Omit<IconMaterial, 'materialKey'>): FactoryMeshPart => ({
    assetId: atlas.texture,
    geometryId: ICON_QUAD,
    geometryData: ICON_QUAD_GEOMETRY,
    material: { ...look, materialKey: `factory:icon:${key}` },
    atlas,
  });

  const iconCell = new Map<string, number>();
  for (const [id, item] of Object.entries(catalog.items)) {
    if (item.iconCell !== undefined) iconCell.set(id, item.iconCell);
  }
  return {
    catalog,
    rules,
    visuals: {
      assets: loader.assets(),
      buildings: new Map(buildings),
      // Piece frames: the straight piece runs along z; the corners are cut so that the left one
      // takes items in moving −x and the right one moving +x (each turning onto +z)
      belt: {
        straight: { parts: straight, turn: 0 },
        left: { parts: left, turn: 1 },
        right: { parts: right, turn: 3 },
      },
      cargo: { parts: [icon('cargo', CARGO_ICON)], iconCell, height: CARGO_HEIGHT },
      recipe: icon('recipe', RECIPE_ICON),
    },
  };
}

const ICON_QUAD = 'factory:iconQuad';
const ICON_QUAD_GEOMETRY = createGltfQuad();

class FactoryLoader {
  private readonly units = new Map<string, Promise<FactoryMeshPart[]>>();
  private readonly materials = new Map<string, Promise<InstanceMaterial>>();
  private readonly loaded = new Set<string>();

  constructor(
    private readonly set: HGRPAssetSet,
    private readonly catalog: HGRPFactoryCatalog,
  ) {}

  assets(): string[] {
    return [...this.loaded];
  }

  async atlas(): Promise<InstanceAtlas> {
    const { file, cell, columns } = this.catalog.iconAtlas;
    const texture = await this.texture(file);
    const image = assetRegistry.getAssetData(texture);
    if (!(image instanceof ImageBitmap)) {
      throw new Error(`[hgrp] factory icon atlas ${file} did not decode to an image`);
    }
    return { texture, columns, rows: image.height / cell };
  }

  /** A unit's primitives, each with its submesh's material, in submesh order. */
  unit(name: string, atlas?: InstanceAtlas): Promise<FactoryMeshPart[]> {
    const key = atlas ? `${name}@atlas` : name;
    let parts = this.units.get(key);
    if (!parts) {
      parts = this.loadUnit(name, atlas);
      this.units.set(key, parts);
    }
    return parts;
  }

  private async loadUnit(name: string, atlas?: InstanceAtlas): Promise<FactoryMeshPart[]> {
    const unit = this.catalog.units[name];
    if (!unit) throw new Error(`[hgrp] factory unit ${name} is not in the catalog`);
    const assetId = `factory:${name}`;
    if (!assetRegistry.getAssetDescriptor(assetId)) {
      await AssetLoader.loadGLB(this.source(unit.file), assetId);
    }
    this.loaded.add(assetId);
    const model = assetRegistry.getAssetData(assetId) as GLTFModel;
    const primitives = model.instances.flatMap((instance) =>
      model.meshes[instance.meshIndex].primitives.map((primitive, index) => ({
        geometryId: `${assetId}_m${instance.meshIndex}_p${index}`,
        geometryData: primitive.geometry,
        index,
      })),
    );
    if (primitives.length !== unit.submeshes.length) {
      throw new Error(
        `[hgrp] factory unit ${name}: ${primitives.length} primitives for ${unit.submeshes.length} submeshes`,
      );
    }
    return Promise.all(
      primitives.map(async ({ geometryId, geometryData, index }) => ({
        assetId,
        geometryId,
        geometryData,
        material: await this.material(unit.submeshes[index].material),
        atlas,
      })),
    );
  }

  private material(name: string): Promise<InstanceMaterial> {
    let material = this.materials.get(name);
    if (!material) {
      const source = this.catalog.materials[name];
      if (!source) throw new Error(`[hgrp] factory material ${name} is not in the catalog`);
      material =
        source.kind === 'belt' ? this.beltMaterial(name, source) : this.loadMaterial(name, source);
      this.materials.set(name, material);
    }
    return material;
  }

  private async loadMaterial(name: string, source: HGRPFactoryMaterial): Promise<GLTFMaterial> {
    const { textures, floats, colors } = source;
    const texture = (path: string | undefined) =>
      path === undefined ? Promise.resolve(undefined) : this.texture(path);
    const [baseColor, normal, orm] = await Promise.all([
      texture(textures.baseColor),
      texture(textures.normal),
      texture(textures.orm),
    ]);
    const alphaTest = floats._EnableAlphaTest === 1;
    const color = colors._BaseColor ?? [1, 1, 1, 1];
    return {
      materialType: 'gltf',
      materialKey: `factory:${name}`,
      baseColorFactor: [color[0], color[1], color[2], color[3]],
      baseColorTexture: baseColor,
      metallicFactor: orm ? 1 : 0,
      roughnessFactor: 1,
      metallicRoughnessTexture: orm,
      occlusionTexture: orm,
      occlusionStrength: floats._OcclusionStrength ?? 1,
      normalTexture: normal,
      normalScale: floats._NormalScale ?? 1,
      emissiveFactor: [0, 0, 0],
      alphaMode: alphaTest ? 'mask' : 'opaque',
      // The shader tests alpha whenever the cutoff is above zero
      alphaCutoff: alphaTest ? (floats._AlphaClipThreshold ?? 0.5) : 0,
      // Unity's Cull: 0 off, 1 front, 2 back
      doubleSided: floats._CullMode === 0,
    };
  }

  // The tint, its speeds and spacings are the material's; how translucent the body is and how
  // bright each layer shows are ours
  private async beltMaterial(name: string, source: HGRPFactoryMaterial): Promise<FlowMaterial> {
    const { textures, floats, colors } = source;
    const [body, sweep, arrows] = await Promise.all(
      [textures.baseColor, textures.blend, textures.blend2].map((path) =>
        path === undefined ? undefined : this.texture(path),
      ),
    );
    const atlas = arrows === undefined ? undefined : this.size(arrows);
    const color = colors._BeltColor ?? [1, 1, 1, 1];
    return {
      materialType: 'flow',
      materialKey: `factory:${name}`,
      color: [color[0], color[1], color[2], BELT_LOOK.opacity * (floats._BeltColorAlpha ?? 1)],
      bodyTexture: body,
      rimIntensity: BELT_LOOK.rim,
      sweep: {
        texture: sweep,
        speed: floats._BlendTexSpeed ?? 0,
        spacing: floats._BlendTexSpace ?? 1,
        intensity: BELT_LOOK.sweep,
      },
      arrows: {
        texture: arrows,
        speed: floats._ArrowUVSpeed ?? 0,
        spacing: floats._ArrowUVSpace ?? 1,
        intensity: BELT_LOOK.arrows,
        cell: 0,
        columns: atlas ? atlas.width / atlas.height : 1,
      },
      doubleSided: floats._CullMode === 0,
    };
  }

  private size(texture: string): { width: number; height: number } {
    const data = assetRegistry.getAssetData(texture);
    if (!(data instanceof ImageBitmap) && !isCompressedTexture(data)) {
      throw new Error(`[hgrp] factory texture ${texture} did not decode to an image`);
    }
    return data;
  }

  private async texture(path: string): Promise<string> {
    const id = `factory:${path}`;
    await AssetLoader.loadTexture(this.source(path), id);
    this.loaded.add(id);
    return id;
  }

  private source(path: string) {
    const source = this.set.file(`${ROOT}${path}`);
    if (!source) throw new Error(`[hgrp] the asset set does not publish ${ROOT}${path}`);
    return source;
  }
}
