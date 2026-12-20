import { MeshRenderComponent } from '@ecs/components/rendering/render/MeshRenderComponent';
import type { World } from '@ecs/core/ecs/World';
import {
  addWardrobeSource,
  dressBody,
  type DressedBody,
  undressBody,
  type WardrobeSource,
} from '@ecs/entities/wardrobe';
import { wardrobeItems } from '@ecs/wardrobe/cooked';
import type { Outfit, WardrobeEntry } from '@ecs/wardrobe/outfit';
import { type ByteSource, readJson } from '@renderer/assets/download';
import { AssetLoader } from '@renderer/webGPU/core/AssetLoader';
import type { HGRPContent } from '../content';
import {
  HGRP_WARDROBE_COOK,
  HGRP_WARDROBE_SCHEMA,
  type HGRPWardrobeBody,
  hgrpWardrobeFiles,
  type HGRPWardrobeIndex,
  hgrpWardrobeIndexPath,
  type HGRPWardrobePreset,
} from '../formats/wardrobe';
import { followsHGRPBody, hgrpSkinMatch, isHGRPSkin } from '../readers/wardrobe';
import { createHGRPMaterialFromPreset, hgrpMaterialKey } from '../render/material';
import { type HGRPCharacter, hgrpCharacterModel } from './character';
import { loadHGRPModel } from './model';

/** A loaded character with the wardrobe that fits it and the models it wears items of. */
export interface HGRPWardrobe {
  dressed: DressedBody;
  rig: string;
  skinTone: HGRPWardrobeBody['skinTone'];
  sources: HGRPWardrobeIndex['sources'];
  catalog: readonly WardrobeEntry[];
  models: Map<string, HGRPWardrobeModel>;
  outfit: Outfit;
}

export interface HGRPWardrobeModel {
  source: WardrobeSource;
  assetId: string;
  preset: HGRPWardrobePreset;
  textures: Readonly<Record<string, ByteSource>>;
}

export const hgrpWardrobeAssetId = (rig: string, id: string) => `hgrp_wardrobe_${rig}_${id}`;

/**
 * The wardrobe that fits the loaded `character`, nothing of it worn or loaded; undefined for a
 * character the set has none for. The character plays its own clips and poses what it wears.
 */
export async function openHGRPWardrobe(
  world: World,
  content: HGRPContent,
  character: HGRPCharacter,
): Promise<HGRPWardrobe | undefined> {
  const path = character.source.wardrobePath;
  const model = hgrpCharacterModel(character);
  if (!path || !model || !character.entity) return undefined;
  const { assets } = content;
  const body = await assets.json<HGRPWardrobeBody>(path, HGRP_WARDROBE_SCHEMA, HGRP_WARDROBE_COOK);
  const index = await assets.json<HGRPWardrobeIndex>(
    hgrpWardrobeIndexPath(body.rig),
    HGRP_WARDROBE_SCHEMA,
    HGRP_WARDROBE_COOK,
  );
  return {
    dressed: {
      world,
      body: character.entity,
      model,
      shape: body.body,
      shared: followsHGRPBody,
      sources: new Map(),
    },
    rig: body.rig,
    skinTone: body.skinTone,
    sources: index.sources,
    catalog: index.items,
    models: new Map(),
    outfit: {},
  };
}

/** Loads wardrobe model `id` as a source of the character's, nothing of it drawn until worn. */
export async function loadHGRPWardrobeModel(
  content: HGRPContent,
  wardrobe: HGRPWardrobe,
  id: string,
  priority?: 'low' | 'normal' | 'high',
): Promise<HGRPWardrobeModel> {
  const known = wardrobe.models.get(id);
  if (known) return known;
  const { assets } = content;
  const files = hgrpWardrobeFiles(wardrobe.rig, id);
  const modelFile = assets.file(files.model);
  const presetFile = assets.file(files.preset);
  if (!modelFile || !presetFile) throw new Error(`[hgrp] the set has no wardrobe model ${id}`);
  const preset = await readJson<HGRPWardrobePreset>(presetFile);
  const textures: Record<string, ByteSource> = {};
  for (const [path, source] of assets.filesOf('wardrobeTexture')) {
    if (path.startsWith(files.textures)) textures[path.slice(files.textures.length)] = source;
  }
  const assetId = hgrpWardrobeAssetId(wardrobe.rig, id);
  await loadHGRPModel({ model: modelFile, assetId, preset, textures, priority });
  const model = AssetLoader.getAssetData<'gltf'>(assetId);
  if (!model) throw new Error(`[hgrp] wardrobe model ${id} loaded but is not registered`);
  const source = addWardrobeSource(
    wardrobe.dressed,
    id,
    assetId,
    model,
    wardrobeItems(id, preset.garments),
  );
  const loaded = { source, assetId, preset, textures };
  wardrobe.models.set(id, loaded);
  return loaded;
}

// Every skin material of `model` drawn in the wearer's skin tone
function matchSkin(model: HGRPWardrobeModel, wearer: HGRPWardrobe['skinTone']): void {
  const { preset, textures } = model;
  const skin = preset.skinTone;
  wearer = preset.wearerTone ?? wearer;
  if (!wearer || !skin) return;
  const render = model.source.entity.getComponent<MeshRenderComponent>(
    MeshRenderComponent.componentName,
  );
  for (const [name, material] of Object.entries(preset.materials)) {
    if (!isHGRPSkin(material)) continue;
    const matched = {
      ...material,
      colors: {
        ...material.colors,
        _BaseColor: hgrpSkinMatch(material.colors._BaseColor ?? [1, 1, 1, 1], wearer, skin),
      },
    };
    const descriptor = createHGRPMaterialFromPreset(
      preset.character,
      name,
      matched,
      (file) => textures[file]?.id,
    );
    descriptor.materialKey = `${descriptor.materialKey}_on_${wearer
      .map((channel) => channel.toFixed(4))
      .join('_')}`;
    render.replaceMaterial(hgrpMaterialKey(preset.character, name), descriptor);
  }
}

/**
 * Draws the character in `outfit` (dressBody): its body and own clothes where the items worn
 * leave them, every worn model's skin in the character's skin tone. Every source of an item of
 * `outfit` has to be loaded.
 */
export function dressHGRPCharacter(wardrobe: HGRPWardrobe, outfit: Outfit): void {
  dressBody(wardrobe.dressed, outfit);
  for (const model of wardrobe.models.values()) matchSkin(model, wardrobe.skinTone);
  wardrobe.outfit = outfit;
}

/** Takes everything off and the wardrobe's models off stage. */
export function closeHGRPWardrobe(wardrobe: HGRPWardrobe): void {
  undressBody(wardrobe.dressed);
  wardrobe.models.clear();
  wardrobe.outfit = {};
}
