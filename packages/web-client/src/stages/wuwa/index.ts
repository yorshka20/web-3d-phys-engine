import { Mesh3DComponent } from '@ecs/components/physics/mesh/Mesh3DComponent';
import { Transform3DComponent } from '@ecs/components/physics/Transform3DComponent';
import { MeshRenderComponent } from '@ecs/components/rendering/render/MeshRenderComponent';
import { SkeletonComponent } from '@ecs/components/rendering/SkeletonComponent';
import type { Entity } from '@ecs/core/ecs/Entity';
import { World } from '@ecs/core/ecs/World';
import { AssetLoader } from '@renderer/webGPU/core/AssetLoader';
import { sceneSettings } from '@renderer/webGPU/renderer/sceneSettings';
import { createStore } from 'zustand/vanilla';

import type { CameraConfig, StageSetup } from '../../app/boot';
import { applyFloorSettings, floorSettings } from '../backdrop';
import { wuwaCharacters, type WuwaAssetManifest, type WuwaCharacterEntry } from './manifest';

// The Wuthering Waves character stage (`?stage=wuwa`, `&character=<id>` picks who shows first).
// The roster is whatever the cooked set under assets/wuwa holds, read from its manifest; a
// character is drawn from its glb's own materials until the wuwa material family exists.

// A character stands about 1.6 m tall on the floor: the orbit looks at its chest
export const WUWA_CAMERA: CameraConfig = {
  target: [0, -0.2, 0],
  distance: 7,
  elevationDegrees: 8,
  fov: 30,
};

export interface WuwaStageState {
  // The set's manifest and where it was read from, against which its file URLs resolve
  manifest: WuwaAssetManifest;
  manifestUrl: string;
  characters: readonly WuwaCharacterEntry[];
  // The character on stage, and the one being loaded to replace it
  shown: string;
  loading: string;
}

/** The stage's state, which the workbench reads; only the stage writes it. */
export const wuwaStage = createStore<WuwaStageState>()(() => ({
  manifest: { files: {} },
  manifestUrl: '',
  characters: [],
  shown: '',
  loading: '',
}));

export interface WuwaControls {
  world: World;
  showCharacter(id: string): Promise<void>;
}

let entity: Entity | undefined;

export async function createWuwaStage(
  world: World,
  mountUI: (controls: WuwaControls) => void,
): Promise<StageSetup> {
  sceneSettings.clearColor = [0.06, 0.06, 0.065];
  applyFloorSettings();

  const controls: WuwaControls = { world, showCharacter: (id) => showCharacter(world, id) };
  mountUI(controls);

  const manifestUrl = new URL(import.meta.env.VITE_WUWA_MANIFEST, window.location.href).href;
  const response = await fetch(manifestUrl);
  if (!response.ok) {
    throw new Error(`[wuwa] manifest ${manifestUrl}: ${response.status} ${response.statusText}`);
  }
  const manifest = (await response.json()) as WuwaAssetManifest;
  const characters = wuwaCharacters(manifest, manifestUrl);
  wuwaStage.setState({ manifest, manifestUrl, characters });
  if (characters.length === 0) {
    console.warn('[wuwa] the asset set holds no character: cook one as assets/wuwa/<id>/<id>.glb');
  } else {
    const requested = new URLSearchParams(window.location.search).get('character');
    const first = characters.find(({ id }) => id === requested) ?? characters[0];
    await showCharacter(world, first.id);
  }
  return { ownsUI: true };
}

async function showCharacter(world: World, id: string): Promise<void> {
  const { characters, shown, loading } = wuwaStage.getState();
  if (id === shown || id === loading) return;
  const character = characters.find((entry) => entry.id === id);
  if (!character) throw new Error(`[wuwa] no character "${id}" in the asset set`);
  const assetId = `wuwa_${character.id}`;
  wuwaStage.setState({ loading: id });
  try {
    await AssetLoader.loadAssets([
      { type: 'gltf_model_url', url: character.model, assetId, priority: 'high' },
    ]);
  } finally {
    // A later pick took over while this one loaded: that one places its own character
    if (wuwaStage.getState().loading === id) wuwaStage.setState({ loading: '' });
  }
  if (wuwaStage.getState().loading !== '') return;

  if (entity) world.removeEntity(entity);
  entity = world.createEntity('object');
  entity.setLabel(assetId);
  entity.addComponent(
    world.createComponent(Mesh3DComponent, {
      descriptor: { type: 'gltf', primitiveType: 'triangle-list', assetId },
    }),
  );
  entity.addComponent(
    world.createComponent(Transform3DComponent, {
      position: [0, floorSettings.height, 0],
      rotation: [0, 0, 0],
      scale: [1, 1, 1],
    }),
  );
  entity.addComponent(world.createComponent(MeshRenderComponent, {}));
  // Every section is skinned: without a skeleton its draws have no joint palette. It holds the
  // bind pose until something plays on it
  entity.addComponent(world.createComponent(SkeletonComponent, {}));
  world.addEntity(entity);
  wuwaStage.setState({ shown: id });
}
