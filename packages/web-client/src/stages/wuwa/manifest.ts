import type { HGRPClipBrowse } from '@hgrp/formats/clips';
import type { WuwaPreset } from '@wuwa/formats/preset';
import type { WuwaClipFile } from '@wuwa/prefabs/clips';
// The wuwa asset set's manifest: the cooked files under assets/wuwa by path, each with the URL it
// is served at. Read by the page and by the dev server plugin (wuwaAssets.ts) alike, so it holds
// nothing of the DOM or of Vite.

export interface WuwaAssetManifest {
  // Path below the set's root (`changli/changli.glb`) -> URL, resolved against the manifest's own
  files: Record<string, string>;
  // What the roster shows of each character, copied from its preset.json, which is too large to
  // fetch for every row
  labels?: Record<string, WuwaCharacterLabel>;
}

export type WuwaCharacterLabel = Pick<WuwaPreset, 'displayName' | 'skin'>;

// A character is a folder whose name does not start with `_` (those are shared), holding a model
// named after it and its passes and materials (_kb design/wuwa-assets/cooked-contract.md)
const CHARACTER_MODEL = /^([^_/][^/]*)\/\1\.glb$/;
const CHARACTER_PRESET = /^([^_/][^/]*)\/preset\.json$/;
// The character's clips: one glb each, joined onto its model by node path, and their index
const CHARACTER_CLIPS = /^([^_/][^/]*)\/clips\/(index\.json|[^/]+\.glb)$/;
// What the characters share, named by path from their preset.json: the base materials'
// defaults and the textures
const SHARED = /^(_materials\/[^/]+\.json|_textures\/.+\.(ktx2|png|hdr))$/;
// The models a character carries (preset.json `attachments`), its own or shared, and their presets
const ATTACHMENTS = /^([^_/][^/]*\/attachments|_attachments)\/.+\.(glb|json)$/;

export function isWuwaAsset(path: string): boolean {
  return (
    CHARACTER_MODEL.test(path) ||
    CHARACTER_PRESET.test(path) ||
    CHARACTER_CLIPS.test(path) ||
    SHARED.test(path) ||
    ATTACHMENTS.test(path)
  );
}

export interface WuwaCharacterEntry {
  id: string;
  model: string;
  // Its passes and materials
  preset: string;
  // Its clips/index.json; absent for a character with no clips cooked
  clips?: string;
  label: WuwaCharacterLabel;
}

/**
 * The name a character is shown by: its Chinese name, else its English one, else its id; an
 * outfit other than the default one follows it (`长离 · 桂枝宁芙`).
 */
export function wuwaCharacterName(entry: WuwaCharacterEntry): string {
  const name = entry.label.displayName;
  const shown = name?.zh ?? name?.en ?? entry.id;
  const skin = entry.label.skin?.default === false ? wuwaSkinName(entry) : undefined;
  return skin ? `${shown} · ${skin}` : shown;
}

/** The outfit's name, when the preset names one. */
export function wuwaSkinName(entry: WuwaCharacterEntry): string | undefined {
  const name = entry.label.skin?.name;
  return name?.zh ?? name?.en;
}

/** A character's clips/index.json (the HGRP clip index's shape, each row naming its file). */
export interface WuwaClipIndex {
  clips: WuwaClipRow[];
}

export interface WuwaClipRow extends WuwaClipFile {
  // Seconds
  duration: number;
  fps: number;
  // Whether it keys the body's root joint, not only cloth, hair or the face
  drivesBody: boolean;
  // Where the clip browser files it; absent from an index cooked before the browse rows
  browse?: HGRPClipBrowse;
}

/** The URL of a file of the set by its path below the root (`_textures/...`), as a preset.json names it. */
export function wuwaAssetUrl(
  manifest: WuwaAssetManifest,
  manifestUrl: string,
  path: string,
): string | undefined {
  const url = manifest.files[path];
  return url === undefined ? undefined : new URL(url, manifestUrl).href;
}

export function wuwaCharacters(
  manifest: WuwaAssetManifest,
  manifestUrl: string,
): WuwaCharacterEntry[] {
  const characters: WuwaCharacterEntry[] = [];
  for (const [path, url] of Object.entries(manifest.files)) {
    const match = CHARACTER_MODEL.exec(path);
    if (!match) continue;
    const id = match[1];
    // A model with no preset is not a character of the set: the cook writes both or neither
    const preset = wuwaAssetUrl(manifest, manifestUrl, `${id}/preset.json`);
    if (preset === undefined) {
      console.warn(`[wuwa] ${id} has a model and no preset.json: re-cook it`);
      continue;
    }
    const clips = wuwaAssetUrl(manifest, manifestUrl, `${id}/clips/index.json`);
    characters.push({
      id,
      model: new URL(url, manifestUrl).href,
      preset,
      clips,
      label: manifest.labels?.[id] ?? {},
    });
  }
  return characters.sort((a, b) => a.id.localeCompare(b.id));
}
