// The wuwa asset set's manifest: the cooked files under assets/wuwa by path, each with the URL it
// is served at. Read by the page and by the dev server plugin (wuwaAssets.ts) alike, so it holds
// nothing of the DOM or of Vite.

export interface WuwaAssetManifest {
  // Path below the set's root (`changli/changli.glb`) -> URL, resolved against the manifest's own
  files: Record<string, string>;
}

// A character is a folder whose name does not start with `_` (those are shared), holding a model
// named after it
const CHARACTER_MODEL = /^([^_/][^/]*)\/\1\.glb$/;

export function isWuwaAsset(path: string): boolean {
  return CHARACTER_MODEL.test(path);
}

export interface WuwaCharacterEntry {
  id: string;
  model: string;
}

export function wuwaCharacters(
  manifest: WuwaAssetManifest,
  manifestUrl: string,
): WuwaCharacterEntry[] {
  const characters: WuwaCharacterEntry[] = [];
  for (const [path, url] of Object.entries(manifest.files)) {
    const match = CHARACTER_MODEL.exec(path);
    if (match) characters.push({ id: match[1], model: new URL(url, manifestUrl).href });
  }
  return characters.sort((a, b) => a.id.localeCompare(b.id));
}
