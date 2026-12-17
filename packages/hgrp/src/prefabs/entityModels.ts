import { type ByteSource, readJson } from '@renderer/assets/download';
import type { SkillSpawnModel } from '@ecs/components/combat/SkillSpawnsComponent';
import { compileAnimGraph } from '@animation/graph/program';
import { attachHumanoidRig } from '@animation/humanoid/binding';
import type { HGRPPreset } from '../formats/preset';
import type { GLTFModel } from '@renderer/assets/GltfModel';
import { AssetLoader } from '@renderer/webGPU/core/AssetLoader';
import { loadHGRPModel } from './model';
import { assetRegistry } from '@renderer/webGPU/core/AssetRegistry';
import type { HGRPAssetSet } from '../assets/assetSet';
import {
  HGRP_ENTITY_LIBRARY_SCHEMA_VERSION,
  type HGRPEntityLibraryFile,
} from '../formats/entities';
import { animatorGraph, modelController } from '../readers/animator';

// The models skill-spawned entities show (`_entities/`, formats/entities.ts), shared by every
// character of the set whose skills spawn them: the index read once, each model loaded once.

/** A loaded entity model, as every entity showing it shows it (each at its own scale). */
export type HGRPEntityModel = Omit<SkillSpawnModel, 'scale'>;

/** The entity library of an asset set. */
export interface HGRPEntityLibrary {
  readonly file: HGRPEntityLibraryFile;
  /** Loads `model` (a key of `file.models`) once; rejects when it fails. */
  model(model: string): Promise<HGRPEntityModel>;
}

/** The set's entity library; undefined when the set has none or it is from another cook. */
export async function openHGRPEntityLibrary(
  assets: HGRPAssetSet,
): Promise<HGRPEntityLibrary | undefined> {
  const index = assets.file('_entities/index.json');
  if (!index) return undefined;
  const file = await readJson<HGRPEntityLibraryFile>(index);
  if (file.schemaVersion !== HGRP_ENTITY_LIBRARY_SCHEMA_VERSION) {
    console.warn(
      `[hgrp] _entities/index.json schema ${file.schemaVersion}, expected ` +
        `${HGRP_ENTITY_LIBRARY_SCHEMA_VERSION} (re-run hgrp-cook convert --entities-only); ` +
        'spawned entities show no model',
    );
    return undefined;
  }
  const textures: Record<string, ByteSource> = {};
  for (const [path, source] of assets.filesOf('entityTexture')) {
    textures[path.split('/').pop()!] = source;
  }
  const loads = new Map<string, Promise<HGRPEntityModel>>();
  return {
    file,
    model(id) {
      let load = loads.get(id);
      if (!load) {
        load = loadEntityModel(assets, file, id, textures);
        load.catch(() => loads.delete(id));
        loads.set(id, load);
      }
      return load;
    },
  };
}

async function loadEntityModel(
  assets: HGRPAssetSet,
  file: HGRPEntityLibraryFile,
  id: string,
  textures: Record<string, ByteSource>,
): Promise<HGRPEntityModel> {
  const row = file.models[id];
  if (!row) throw new Error(`[hgrp] entity model ${id} is not in _entities/index.json`);
  const model = assets.file(`_entities/${row.model}`);
  const presetFile = assets.file(`_entities/${row.preset}`);
  if (!model || !presetFile) throw new Error(`[hgrp] entity model ${id} is not in the asset set`);
  const avatar = row.avatar && assets.file(`_entities/${row.avatar}`);
  const avatarBinding = row.avatarBinding && assets.file(`_entities/${row.avatarBinding}`);
  if (row.avatar && !(avatar && avatarBinding)) {
    throw new Error(`[hgrp] entity model ${id}: its Avatar is not in the asset set`);
  }
  const assetId = `_entities/${id}`;
  if (!assetRegistry.getAssetDescriptor(assetId)) {
    const clips = (row.animator?.states ?? []).flatMap((state) => {
      const source = state.clip && assets.file(`_entities/${state.clip}`);
      return source && state.clipName ? [{ name: state.clipName, source }] : [];
    });
    await loadHGRPModel({
      model,
      assetId,
      preset: await readJson<HGRPPreset>(presetFile),
      textures,
      flags: {},
      posed: clips.length > 0,
    });
    if (avatar && avatarBinding) {
      // Before any clip is attached: a humanoid clip's body is solved against it at play time
      const model = assetRegistry.getAssetDescriptor<'gltf'>(assetId)?.rawData as GLTFModel;
      attachHumanoidRig(model, await readJson(avatar), await readJson(avatarBinding));
    }
    await AssetLoader.loadGLTFClips(assetId, clips);
    // The library hands the model out again after its last spawned entity goes
    assetRegistry.persist(assetId);
  }
  const loaded = assetRegistry.getAssetDescriptor<'gltf'>(assetId)?.rawData as
    | GLTFModel
    | undefined;
  return {
    assetId,
    // A model with no skin is drawn as it stands: a skeleton would wait for a pose never given
    skinned: loaded?.nodes !== undefined,
    program: row.animator
      ? compileAnimGraph(animatorGraph(modelController(id, row.animator)))
      : undefined,
  };
}
