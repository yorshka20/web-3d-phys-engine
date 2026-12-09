import { mat4 } from 'gl-matrix';
import { InstanceRenderComponent } from '@ecs/components/rendering/InstanceRenderComponent';
import type { World } from '@ecs/core/ecs/World';
import { createScenery } from '@ecs/entities/scenery';
import { AssetLoader } from '@renderer/webGPU/core/AssetLoader';
import { assetRegistry } from '@renderer/webGPU/core/AssetRegistry';

import { applyFloorSettings, floorSettings } from '../backdrop';
import { hgrpStage } from './characters';

// The sets a character can stand in: static glTF models authored in metres with their floor at
// y = 0, placed in the stage's layout frame (its global scale and ground height) like the
// characters. The stage's own floor plane is hidden while one is shown.
export const HGRP_SCENERY = [
  {
    id: 'sponza',
    // Khronos glTF sample (CC BY 3.0, Crytek / Frank Meinl): fetched like stages/gltf.ts
    url: `${import.meta.env.VITE_GLTF_SAMPLES_BASE}/Sponza/glTF/Sponza.gltf`,
  },
] as const;

export type HGRPSceneryId = (typeof HGRP_SCENERY)[number]['id'];

const LABEL_PREFIX = 'scenery:';

/** Shows one set (replacing the one shown), or none. */
export async function selectHGRPScenery(world: World, id: HGRPSceneryId | 'none'): Promise<void> {
  const shown = [...world.getEntitiesWithComponents([InstanceRenderComponent])].filter((entity) =>
    entity.getLabel().startsWith(LABEL_PREFIX),
  );
  if (shown.some((entity) => entity.getLabel() === LABEL_PREFIX + id)) return;
  for (const entity of shown) world.removeEntity(entity);

  const scenery = HGRP_SCENERY.find((entry) => entry.id === id);
  if (scenery) floorSettings.mode = 'hidden';
  else if (shown.length > 0 && floorSettings.mode === 'hidden') floorSettings.mode = 'checker';
  applyFloorSettings();
  if (!scenery) return;

  const assetId = `scenery_${scenery.id}`;
  if (!assetRegistry.getAssetDescriptor(assetId)) {
    await AssetLoader.loadAssets([
      { type: 'gltf_model_url', url: scenery.url, assetId, priority: 'normal' },
    ]);
  }
  const { globalScale, groundY } = hgrpStage;
  const placement = mat4.fromRotationTranslationScale(
    mat4.create(),
    [0, 0, 0, 1],
    [0, groundY, 0],
    [globalScale, globalScale, globalScale],
  );
  createScenery(world, { label: LABEL_PREFIX + id, assetId, placement });
}
