import { mat4 } from 'gl-matrix';
import { InstanceRenderComponent } from '@ecs/components/rendering/InstanceRenderComponent';
import type { World } from '@ecs/core/ecs/World';
import { createScenery, type SceneryGround } from '@ecs/entities/scenery';
import { AssetLoader } from '@renderer/webGPU/core/AssetLoader';
import { assetRegistry } from '@renderer/webGPU/core/AssetRegistry';
import { createStore } from 'zustand/vanilla';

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
    // The courtyard floor, its kerbs and steps, the gallery floor
    ground: [
      { mesh: 0, primitive: 46 },
      { mesh: 0, primitive: 45 },
      { mesh: 0, primitive: 9 },
    ],
  },
] as const satisfies readonly { id: string; url: string; ground?: SceneryGround }[];

export type HGRPSceneryId = (typeof HGRP_SCENERY)[number]['id'];

const LABEL_PREFIX = 'scenery:';
// The circle about the camera's target a set is cleared from (its ground excepted), as a
// fraction of the view's half height
const CAMERA_CLEARANCE = 0.7;

export interface HGRPSceneryState {
  // The set last asked for
  selected: HGRPSceneryId | 'none';
  // The set whose parts are being fetched
  loading: HGRPSceneryId | undefined;
}

export const hgrpScenery = createStore<HGRPSceneryState>()(() => ({
  selected: 'none',
  loading: undefined,
}));

// Selections run one after another, so a set is only ever removed once it is built: a set built
// and then replaced gives its assets back through the entity's release (InstanceRenderComponent
// → AssetRegistry → the resource graph), whereas a set abandoned mid-load would leave its
// registered assets with no user to release them.
let selections: Promise<void> = Promise.resolve();

/**
 * Shows one set (replacing the one shown), or none. The replaced set leaves with its entities:
 * removing them releases their instance buffers (the entity's resource root) and their models,
 * whose textures and GPU copies are evicted with their last user at the renderer's next collect.
 * A selection that a newer one overtakes while it waits for its turn is skipped.
 */
export function selectHGRPScenery(world: World, id: HGRPSceneryId | 'none'): Promise<void> {
  hgrpScenery.setState({ selected: id });
  const run = selections.then(() => {
    if (hgrpScenery.getState().selected === id) return showHGRPScenery(world, id);
  });
  selections = run.catch(() => {});
  return run;
}

async function showHGRPScenery(world: World, id: HGRPSceneryId | 'none'): Promise<void> {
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
    hgrpScenery.setState({ loading: scenery.id });
    try {
      await AssetLoader.loadAssets([
        { type: 'gltf_model_url', url: scenery.url, assetId, priority: 'normal' },
      ]);
    } finally {
      hgrpScenery.setState({ loading: undefined });
    }
  }
  const { globalScale, groundY } = hgrpStage;
  const placement = mat4.fromRotationTranslationScale(
    mat4.create(),
    [0, 0, 0, 1],
    [0, groundY, 0],
    [globalScale, globalScale, globalScale],
  );
  createScenery(world, {
    label: LABEL_PREFIX + id,
    assetId,
    placement,
    cameraClearance: CAMERA_CLEARANCE,
    ground: scenery.ground,
  });
}
