import { type HGRPAssetSet, openHGRPAssetSet } from '@hgrp/assets/assetSet';
import { buildPackSource } from './buildPackSource';
import type { PackSourcePool } from './buildPackServices';

/** The asset set this build is pointed at (`VITE_HGRP_MANIFEST`, `VITE_HGRP_KEY`). */
export function openBuildHGRPAssets(workers: PackSourcePool): Promise<HGRPAssetSet> {
  return openHGRPAssetSet(new URL(import.meta.env.VITE_HGRP_MANIFEST, window.location.href).href, {
    readerLoader: buildPackSource(import.meta.env.VITE_HGRP_KEY, workers),
  });
}
