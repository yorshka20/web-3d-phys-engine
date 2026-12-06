import { type HGRPAssetSet, openHGRPAssetSet } from '@hgrp/assets/assetSet';

/** The asset set this build is pointed at (`VITE_HGRP_MANIFEST`, `VITE_HGRP_KEY`). */
export function openBuildHGRPAssets(): Promise<HGRPAssetSet> {
  return openHGRPAssetSet(new URL(import.meta.env.VITE_HGRP_MANIFEST, window.location.href).href, {
    key: import.meta.env.VITE_HGRP_KEY || undefined,
  });
}
