import type { Entity } from '@ecs/core/ecs/Entity';
import type { World } from '@ecs/core/ecs/World';
import { MeshRenderComponent } from '@ecs/components/rendering/render/MeshRenderComponent';
import {
  addWardrobeSource,
  dressBody,
  type DressedBody,
  type WardrobeSource,
} from '@ecs/entities/wardrobe';
import type { Outfit } from '@ecs/wardrobe/outfit';
import type { GLTFModel } from '@renderer/assets/GltfModel';
import type { ByteSource } from '@renderer/assets/download';
import { AssetLoader } from '@renderer/webGPU/core/AssetLoader';
import type { WuwaPreset } from '../formats/preset';
import {
  followsWuwaBody,
  WUWA_LEAD_SLOT,
  wuwaSkinMatch,
  wuwaWardrobeItems,
} from '../readers/wardrobe';
import { createWuwaMaterial, wuwaMaterialKey } from '../render/material/descriptor';
import { loadWuwaModel } from './model';

type SetFile = (path: string) => ByteSource | undefined;

/** A complete body of the set with the wardrobe models it wears items of. */
export interface WuwaDressed {
  dressed: DressedBody;
  preset: WuwaPreset;
  file: SetFile;
  // Each source's preset and files, by the wardrobe model's id
  models: Map<string, WuwaWardrobeModel>;
}

export interface WuwaWardrobeModel {
  source: WardrobeSource;
  assetId: string;
  preset: WuwaPreset;
  // Its clips/index.json below the set's root
  clips: string;
}

/** Where the set keeps a body type's wardrobe, below its root. */
export const wuwaWardrobeIndex = (bodyType: string) => `_wardrobe/${bodyType}/index.json`;

export function wuwaWardrobeFiles(bodyType: string, id: string) {
  const dir = `_wardrobe/${bodyType}/${id}`;
  return {
    model: `${dir}/${id}.glb`,
    preset: `${dir}/preset.json`,
    clips: `${dir}/clips/index.json`,
  };
}

export const wuwaWardrobeAssetId = (id: string) => `wuwa_wardrobe_${id}`;

/** The loaded body `assetId` on `body`, ready to wear its body type's wardrobe. */
export function wuwaDressedBody(
  world: World,
  body: Entity,
  assetId: string,
  preset: WuwaPreset,
  file: SetFile,
): WuwaDressed {
  const model = AssetLoader.getAssetData<'gltf'>(assetId);
  if (!model || !preset.bodyType || !preset.body) {
    throw new Error(`[wuwa] ${preset.character} is no body a wardrobe is worn on`);
  }
  return {
    dressed: {
      world,
      body,
      model,
      shape: preset.body,
      shared: followsWuwaBody,
      leadSlot: WUWA_LEAD_SLOT,
      sources: new Map(),
    },
    preset,
    file,
    models: new Map(),
  };
}

/** Loads wardrobe model `id` as a source of the body's, nothing of it drawn until worn. */
export async function loadWuwaWardrobeModel(
  body: WuwaDressed,
  id: string,
  priority?: 'low' | 'normal' | 'high',
): Promise<WuwaWardrobeModel> {
  const files = wuwaWardrobeFiles(body.preset.bodyType!, id);
  const required = (path: string) => {
    const source = body.file(path);
    if (!source) throw new Error(`[wuwa] the set has no ${path}`);
    return source;
  };
  const assetId = wuwaWardrobeAssetId(id);
  const preset = await loadWuwaModel({
    assetId,
    model: required(files.model),
    preset: required(files.preset),
    file: body.file,
    priority,
  });
  const model = AssetLoader.getAssetData<'gltf'>(assetId) as GLTFModel | undefined;
  if (!model || !preset.garments) throw new Error(`[wuwa] ${id} is no wardrobe model`);
  const source = addWardrobeSource(
    body.dressed,
    id,
    assetId,
    model,
    wuwaWardrobeItems(id, preset.garments),
  );
  const loaded = { source, assetId, preset, clips: files.clips };
  body.models.set(id, loaded);
  return loaded;
}

// Every material of `preset` that tints skin, drawn on `entity` with its SkinColor times `match`
// (undefined: as cooked)
function matchSkin(
  entity: Entity,
  preset: WuwaPreset,
  file: SetFile,
  match: readonly [number, number, number] | undefined,
): void {
  const render = entity.getComponent<MeshRenderComponent>(MeshRenderComponent.componentName);
  for (const [name, material] of Object.entries(preset.materials)) {
    const skin = material.colors.SkinColor;
    if (!skin) continue;
    const key = wuwaMaterialKey(preset.character, name);
    if (!match) {
      render.replaceMaterial(key, undefined);
      continue;
    }
    const matched = {
      ...preset,
      materials: {
        ...preset.materials,
        [name]: {
          ...material,
          colors: {
            ...material.colors,
            SkinColor: [skin[0] * match[0], skin[1] * match[1], skin[2] * match[2], skin[3]],
          },
        },
      },
    };
    const id = `skin_${match.map((channel) => channel.toFixed(4)).join('_')}`;
    render.replaceMaterial(
      key,
      createWuwaMaterial(matched, name, (path) => file(path)?.id, id),
    );
  }
}

/**
 * Draws the body in `outfit` (dressBody), every skin matched to the face worn: the body's and
 * every other model's SkinColor by the face's skin tone. Returns the model that plays the
 * character's clips, the face's.
 */
export function dressWuwaBody(
  body: WuwaDressed,
  outfit: Outfit,
  hiddenNodes?: ReadonlySet<string>,
): WuwaWardrobeModel | undefined {
  const { worn, leader } = dressBody(body.dressed, outfit, hiddenNodes);
  const faceOf = worn.find((item) => item.slot === WUWA_LEAD_SLOT)?.source;
  const face = faceOf === undefined ? undefined : body.models.get(faceOf);
  const tone = face?.preset.skinTone;
  const own = body.preset.skinTone;
  matchSkin(body.dressed.body, body.preset, body.file, tone && own && wuwaSkinMatch(tone, own));
  for (const model of body.models.values()) {
    const skin = model.preset.skinTone;
    matchSkin(
      model.source.entity,
      model.preset,
      body.file,
      tone && skin && model !== face ? wuwaSkinMatch(tone, skin) : undefined,
    );
  }
  return leader && body.models.get(leader.id);
}
