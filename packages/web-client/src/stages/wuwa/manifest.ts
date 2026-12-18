// The wuwa asset set's manifest: the cooked files under assets/wuwa by path, each with the URL it
// is served at. Read by the page and by the dev server plugin (wuwaAssets.ts) alike, so it holds
// nothing of the DOM or of Vite.

export interface WuwaAssetManifest {
  // Path below the set's root (`changli/changli.glb`) -> URL, resolved against the manifest's own
  files: Record<string, string>;
}

// A character is a folder whose name does not start with `_` (those are shared), holding a model
// named after it and its passes and materials (_kb design/wuwa-assets/cooked-contract.md)
const CHARACTER_MODEL = /^([^_/][^/]*)\/\1\.glb$/;
const CHARACTER_MATERIALS = /^([^_/][^/]*)\/materials\.json$/;
// What the characters share, named by path from their materials.json: the base materials'
// defaults and the textures
const SHARED = /^(_materials\/[^/]+\.json|_textures\/.+\.(ktx2|png|hdr))$/;

export function isWuwaAsset(path: string): boolean {
  return CHARACTER_MODEL.test(path) || CHARACTER_MATERIALS.test(path) || SHARED.test(path);
}

export interface WuwaCharacterEntry {
  id: string;
  model: string;
  // Absent for a character cooked before its materials were
  materials?: string;
}

/** The URL of a file of the set by its path below the root (`_textures/...`), as a materials.json names it. */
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
    const materials = wuwaAssetUrl(manifest, manifestUrl, `${id}/materials.json`);
    characters.push({ id, model: new URL(url, manifestUrl).href, materials });
  }
  return characters.sort((a, b) => a.id.localeCompare(b.id));
}
