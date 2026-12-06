// What the asset set holds for each character folder and for the weapon library, as URLs and
// paths: read once from the manifest, so a character costs nothing until it is loaded.
import type { HGRPWeaponIndex } from '../formats/weapons';
import type { HGRPAssetSet } from './assetSet';
import type { HGRPClipBrowse, HGRPClipIndexRow, HGRPClipTag, HGRPClipUse } from '../formats/clips';
import { hgrpClipFolderOf } from './manifest';

// One clip file of the pool (assets/hgrp/<folder>/clips/<clip>.glb) as one character sees it:
// `own` for the clips in its own folder, listed first under their bare name; the body-type
// sets (`_common/<bodyType>/<clip>`) and every other character's clips (`<folder>/<clip>`)
// follow, so a rig can be driven by any clip on the stage (matched by node path — the shared
// Bip001 chain moves, the rest holds its pose). The pool is a catalogue: a clip's file is
// fetched and joined onto the model the first time it is asked for, never up front — with a
// thousand clips in the set, eager loading would cost each character gigabytes.
export interface HGRPClipSource {
  name: string;
  url: string;
  own: boolean;
  // The clip folder it comes from (`pelica`, `_common/boy`)
  folder: string;
  // From the folder's clips/index.json (formats/clips.ts): seconds, and whether the clip keys
  // the body's root joint. An overlay that only moves cloth or hair is still in the pool, but
  // never the clip a character starts with.
  duration: number;
  drivesBody: boolean;
  // The body is solved from muscle curves against the playing character's Avatar; on a
  // character without one only the secondary bones move
  humanoid: boolean;
  use?: HGRPClipUse;
  tags: readonly HGRPClipTag[];
  browse: HGRPClipBrowse;
}

export interface HGRPCharacterSource {
  modelUrl: string;
  presetUrl: string;
  textureUrls: Record<string, string>;
  clips: readonly HGRPClipSource[];
  // The character's Unity Avatar and the converter's binding of it to the glb, for the
  // characters that have humanoid clips (hgrp-cook convert)
  avatarUrl?: string;
  avatarBindingUrl?: string;
  // The face rig, resting emotion and blink (facial.json), for the characters with a face rig
  facialUrl?: string;
  // The Character Info light rig (prefabs/lightRig.ts); three characters have no Character Info
  // prefab in the asset set and therefore no rig
  lightingUrl?: string;
  // The converter's binding of the rig's follower anchors to the glb
  lightingBindingUrl?: string;
  // Where the weapons and props the character mounts sit in its glb (hgrp-cook attachments)
  attachmentsUrl?: string;
  // The effects its clips fire, placed on the glb's nodes (hgrp-cook vfx)
  vfxPath?: string;
  // Its Animator states and what its props play in each (prefabs/animator.ts)
  animatorUrl?: string;
  // Its world side: skills and their timelines, where their effects mount, body type, movement
  // data (formats/battle.ts); the characters the export gives a world template
  battlePath?: string;
  // The props' own clips, by attached animation name (`props/<mount>/<clip>`)
  propClipUrls: Record<string, string>;
  // Its world weapons (prefabs/worldWeapons.ts), by path in the folder (`world/index.json`, ...)
  worldUrls: Record<string, string>;
}

// A weapon of the library (assets/hgrp/_weapons/), shared by every character that mounts it:
// one asset per model, one entity per socket it fills
export interface HGRPWeaponSource {
  id: string;
  // The data's weapon type (`sword`, `funnel`, ...): weapons of one type fit the same sockets
  type: string;
  rarity: number;
  name: { en: string; cn: string };
  model: string;
  // The characters it is the signature weapon of
  signatureOf: readonly string[];
  modelUrl: string;
  presetUrl: string;
  // The max-refinement variant (精炼满级), for the weapons that have one
  refinedUrl: string | undefined;
  // The effects the model carries (prefabs/weaponEffects.ts), for the weapons that have any; a
  // path in the asset set
  effectsPath: string | undefined;
  textureUrls: Record<string, string>;
}

export function hgrpWeaponAssetId(weapon: HGRPWeaponSource, refined = false): string {
  return `hgrp_weapon_${weapon.model}${refined ? '_refined' : ''}`;
}

function folderOf(path: string): string {
  return path.split('/')[0];
}

// The files of a kind grouped by character folder, each keyed by `name` of its path
function byFolder(
  files: ReadonlyMap<string, string>,
  name: (path: string, folder: string) => string,
): Map<string, Record<string, string>> {
  const grouped = new Map<string, Record<string, string>>();
  for (const [path, url] of files) {
    const folder = folderOf(path);
    const urls = grouped.get(folder) ?? {};
    urls[name(path, folder)] = url;
    grouped.set(folder, urls);
  }
  return grouped;
}

/**
 * Every character folder of the set, in manifest order, with its files. A folder with a model
 * but no preset is left out.
 */
export function readHGRPCharacterSources(
  assets: HGRPAssetSet,
): { folder: string; source: HGRPCharacterSource }[] {
  const fileIn = (folder: string, name: string) => assets.url(`${folder}/${name}`);
  const pathIn = (folder: string, name: string) =>
    assets.url(`${folder}/${name}`) ? `${folder}/${name}` : undefined;

  const worldUrlsByFolder = byFolder(assets.filesOf('worldWeapon'), (path, folder) =>
    path.slice(folder.length + 1),
  );
  const propClipUrlsByFolder = byFolder(assets.filesOf('propClip'), (path, folder) =>
    path.slice(`${folder}/clips/`.length).replace(/\.glb$/, ''),
  );
  const textureUrlsByFolder = byFolder(assets.filesOf('texture'), (path) => path.split('/').pop()!);

  // Clips live beside the model they were baked against, one glTF file per clip
  // (hgrp-cook convert, from the export's clip FBX files), and are joined onto a model
  // by node path when first selected — the model glb is never rewritten for a clip. Every clip
  // in the set is one pool: a character lists its own first, then the shared body-type sets,
  // then everyone else's.
  const clipInfo = new Map<string, HGRPClipIndexRow>();
  for (const [folder, index] of Object.entries(assets.manifest.clipIndexes)) {
    for (const clip of index.clips) clipInfo.set(`${folder}/${clip.name}`, clip);
  }
  const clipPool = [...assets.filesOf('clip')]
    .flatMap(([path, url]) => {
      const folder = hgrpClipFolderOf(path);
      const clip = path
        .split('/')
        .pop()!
        .replace(/\.glb$/, '');
      const info = clipInfo.get(`${folder}/${clip}`);
      if (!info) {
        console.warn(`[hgrp] ${path} is not in its folder's clip index, skipped`);
        return [];
      }
      return [
        {
          folder,
          clip,
          url,
          duration: info.duration,
          drivesBody: info.drivesBody,
          humanoid: info.humanoid ?? false,
          use: info.use,
          tags: info.tags ?? [],
          browse: info.browse,
        },
      ];
    })
    .sort((a, b) => a.folder.localeCompare(b.folder) || a.clip.localeCompare(b.clip));
  const shared = (entry: { folder: string }) => (entry.folder.startsWith('_') ? 0 : 1);
  const clipsFor = (folder: string): HGRPClipSource[] => [
    ...clipPool
      .filter((entry) => entry.folder === folder)
      .map((entry) => ({ ...entry, name: entry.clip, own: true })),
    ...clipPool
      .filter((entry) => entry.folder !== folder)
      .sort((a, b) => shared(a) - shared(b))
      .map((entry) => ({ ...entry, name: `${entry.folder}/${entry.clip}`, own: false })),
  ];

  return [...assets.filesOf('model')].flatMap(([path, modelUrl]) => {
    const folder = folderOf(path);
    const presetUrl = fileIn(folder, 'preset.json');
    if (!presetUrl) {
      console.warn(`[hgrp] ${folder} has no preset.json, skipped`);
      return [];
    }
    const source: HGRPCharacterSource = {
      modelUrl,
      presetUrl,
      textureUrls: textureUrlsByFolder.get(folder) ?? {},
      clips: clipsFor(folder),
      avatarUrl: fileIn(folder, 'avatar.json'),
      avatarBindingUrl: fileIn(folder, 'avatar.binding.json'),
      facialUrl: fileIn(folder, 'facial.json'),
      lightingUrl: fileIn(folder, 'lighting.json'),
      lightingBindingUrl: fileIn(folder, 'lighting.binding.json'),
      attachmentsUrl: fileIn(folder, 'attachments.json'),
      vfxPath: pathIn(folder, 'vfx.json'),
      animatorUrl: fileIn(folder, 'animator.json'),
      battlePath: pathIn(folder, 'battle.json'),
      propClipUrls: propClipUrlsByFolder.get(folder) ?? {},
      worldUrls: worldUrlsByFolder.get(folder) ?? {},
    };
    return [{ folder, source }];
  });
}

/** The weapon library: every weapon of _weapons/index.json, with the files of its model. */
export async function readHGRPWeaponLibrary(
  assets: HGRPAssetSet,
  fetchFn: typeof fetch = fetch,
): Promise<HGRPWeaponSource[]> {
  const textureUrls: Record<string, string> = {};
  for (const [path, url] of assets.filesOf('weaponTexture')) {
    textureUrls[path.split('/').pop()!] = url;
  }
  const indexUrl = assets.url('_weapons/index.json');
  if (!indexUrl) return [];
  const index = (await (await fetchFn(indexUrl)).json()) as HGRPWeaponIndex;
  return Object.entries(index.weapons).flatMap(([id, weapon]) => {
    const modelUrl = assets.url(`_weapons/${weapon.model}/${weapon.model}.glb`);
    const presetUrl = assets.url(`_weapons/${weapon.model}/preset.json`);
    if (!modelUrl || !presetUrl) {
      console.warn(`[hgrp] weapon ${id}: model ${weapon.model} is not in the asset manifest`);
      return [];
    }
    const refinedUrl = assets.url(`_weapons/${weapon.model}/refined.json`);
    const effects = `_weapons/${weapon.model}/effects.json`;
    const effectsPath = assets.url(effects) ? effects : undefined;
    return [{ id, ...weapon, modelUrl, presetUrl, refinedUrl, effectsPath, textureUrls }];
  });
}
