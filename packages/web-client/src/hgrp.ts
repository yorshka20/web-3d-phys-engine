import { installAssetCache } from './app/assetCache';
import { bootApp } from './app/boot';
import { createHGRPStage, HGRP_CAMERA } from './stages/hgrp';

// The HGRP-only entry (hgrp.html, the published page): one stage, no stage switch, and none
// of the scene-space debug aids
window.addEventListener('load', () => {
  installAssetCache(import.meta.env.VITE_HGRP_MANIFEST);
  void bootApp({
    stage: createHGRPStage,
    camera: HGRP_CAMERA,
    coordinate: false,
    targetIndicator: false,
  });
});
