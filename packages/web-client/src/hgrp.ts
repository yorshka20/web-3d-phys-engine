import { installAssetCache } from './app/assetCache';
import { bootApp } from './app/boot';
import { createHGRPStage, HGRP_CAMERA, hgrpRendererExtensions } from './stages/hgrp';

// The HGRP-only entry (hgrp.html, the published page): one stage, no stage switch, and none
// of the scene-space debug aids
window.addEventListener('load', () => {
  installAssetCache(import.meta.env.VITE_HGRP_MANIFEST);
  void bootApp({
    stage: (world) =>
      createHGRPStage(world, async (on) =>
        (await import('./ui/hgrp/mount')).mountHGRPWorkbench(on),
      ),
    camera: HGRP_CAMERA,
    coordinate: false,
    targetIndicator: false,
    cameraShortcuts: true,
    rendererExtensions: hgrpRendererExtensions(),
  });
});
