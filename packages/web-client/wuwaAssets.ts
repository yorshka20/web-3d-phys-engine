import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Plugin } from 'vite';
import {
  isWuwaAsset,
  type WuwaAssetManifest,
  type WuwaCharacterLabel,
} from './src/stages/wuwa/manifest.ts';

export const WUWA_ASSET_ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  'assets/wuwa',
);

function* filesBelow(folder: string): Generator<string> {
  if (!fs.existsSync(folder)) return;
  for (const entry of fs.readdirSync(folder, { withFileTypes: true })) {
    const entryPath = path.join(folder, entry.name);
    if (entry.isDirectory()) yield* filesBelow(entryPath);
    else if (entry.isFile()) yield entryPath;
  }
}

// Dev: the manifest named by VITE_WUWA_MANIFEST is generated per request from the gitignored
// asset folder, its URLs pointing at the files the dev server serves from the package root, so a
// freshly cooked character shows up on reload
export function wuwaAssetManifestDevPlugin(): Plugin {
  let manifestPath = '';
  let packageRoot = '';
  return {
    name: 'wuwa-asset-manifest-dev',
    apply: 'serve',
    configResolved(config) {
      manifestPath = config.env.VITE_WUWA_MANIFEST ?? '';
      packageRoot = config.root;
    },
    configureServer(server) {
      if (!manifestPath.startsWith('/')) return;
      server.middlewares.use((req, res, next) => {
        if (req.url?.split('?')[0] !== manifestPath) return next();
        const base = '/' + path.relative(packageRoot, WUWA_ASSET_ROOT).split(path.sep).join('/');
        const files: Record<string, string> = {};
        const labels: Record<string, WuwaCharacterLabel> = {};
        for (const file of filesBelow(WUWA_ASSET_ROOT)) {
          const rel = path.relative(WUWA_ASSET_ROOT, file).split(path.sep).join('/');
          if (!isWuwaAsset(rel)) continue;
          files[rel] = `${base}/${rel}`;
          const preset = /^([^_/][^/]*)\/preset\.json$/.exec(rel);
          if (preset) labels[preset[1]] = labelOf(file);
        }
        const manifest: WuwaAssetManifest = { files, labels };
        res.setHeader('Content-Type', 'application/json');
        res.setHeader('Cache-Control', 'no-store');
        res.end(JSON.stringify(manifest));
      });
    },
  };
}

const labelCache = new Map<string, { mtimeMs: number; label: WuwaCharacterLabel }>();

// A preset is read again only once it was cooked again
function labelOf(presetFile: string): WuwaCharacterLabel {
  const { mtimeMs } = fs.statSync(presetFile);
  const cached = labelCache.get(presetFile);
  if (cached?.mtimeMs === mtimeMs) return cached.label;
  const { displayName, skin } = JSON.parse(
    fs.readFileSync(presetFile, 'utf8'),
  ) as WuwaCharacterLabel;
  const label = { displayName, skin };
  labelCache.set(presetFile, { mtimeMs, label });
  return label;
}
