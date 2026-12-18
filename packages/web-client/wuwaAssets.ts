import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Plugin } from 'vite';
import { isWuwaAsset, type WuwaAssetManifest } from './src/stages/wuwa/manifest.ts';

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
        for (const file of filesBelow(WUWA_ASSET_ROOT)) {
          const rel = path.relative(WUWA_ASSET_ROOT, file).split(path.sep).join('/');
          if (isWuwaAsset(rel)) files[rel] = `${base}/${rel}`;
        }
        const manifest: WuwaAssetManifest = { files };
        res.setHeader('Content-Type', 'application/json');
        res.setHeader('Cache-Control', 'no-store');
        res.end(JSON.stringify(manifest));
      });
    },
  };
}
