import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Plugin } from 'vite';
import {
  HGRP_CLIP_INDEX,
  hgrpAssetKind,
  type HGRPAssetManifest,
  type HGRPClipIndex,
} from './src/stages/hgrp/assetManifest';

export const HGRP_ASSET_ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  'assets/hgrp',
);

export interface HGRPAssetScan {
  // Published asset paths under the root, posix-separated, sorted
  files: string[];
  clipIndexes: Record<string, HGRPClipIndex>;
}

export function scanHGRPAssets(root: string = HGRP_ASSET_ROOT): HGRPAssetScan {
  const files: string[] = [];
  const clipIndexes: Record<string, HGRPClipIndex> = {};
  if (!fs.existsSync(root)) return { files, clipIndexes };
  for (const entry of fs.readdirSync(root, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) continue;
    const rel = path
      .relative(root, path.join(entry.parentPath, entry.name))
      .split(path.sep)
      .join('/');
    if (HGRP_CLIP_INDEX.test(rel)) {
      clipIndexes[rel.replace(/\/clips\/index\.json$/, '')] = JSON.parse(
        fs.readFileSync(path.join(root, rel), 'utf8'),
      );
    } else if (hgrpAssetKind(rel)) {
      files.push(rel);
    }
  }
  files.sort();
  return { files, clipIndexes };
}

// Dev: the manifest named by VITE_HGRP_MANIFEST is generated per request from the asset folder,
// and its URLs point at the files themselves, which the dev server serves from the package
// root — so a freshly converted character shows up on reload with no build step.
export function hgrpAssetManifestDevPlugin(): Plugin {
  let manifestPath = '';
  let packageRoot = '';
  return {
    name: 'hgrp-asset-manifest-dev',
    apply: 'serve',
    configResolved(config) {
      manifestPath = config.env.VITE_HGRP_MANIFEST ?? '';
      packageRoot = config.root;
    },
    configureServer(server) {
      if (!manifestPath.startsWith('/')) return;
      server.middlewares.use((req, res, next) => {
        if (req.url?.split('?')[0] !== manifestPath) return next();
        const { files, clipIndexes } = scanHGRPAssets();
        const base = '/' + path.relative(packageRoot, HGRP_ASSET_ROOT).split(path.sep).join('/');
        const manifest: HGRPAssetManifest = {
          files: Object.fromEntries(files.map((file) => [file, `${base}/${file}`])),
          clipIndexes,
        };
        res.setHeader('Content-Type', 'application/json');
        res.setHeader('Cache-Control', 'no-store');
        res.end(JSON.stringify(manifest));
      });
    },
  };
}
