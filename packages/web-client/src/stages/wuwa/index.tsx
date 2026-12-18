import { Mesh3DComponent } from '@ecs/components/physics/mesh/Mesh3DComponent';
import { Transform3DComponent } from '@ecs/components/physics/Transform3DComponent';
import { MeshRenderComponent } from '@ecs/components/rendering/render/MeshRenderComponent';
import { SkeletonComponent } from '@ecs/components/rendering/SkeletonComponent';
import type { Entity } from '@ecs/core/ecs/Entity';
import { World } from '@ecs/core/ecs/World';
import { AssetLoader } from '@renderer/webGPU/core/AssetLoader';
import { sceneSettings } from '@renderer/webGPU/renderer/sceneSettings';
import { Command } from 'cmdk';
import { Search } from 'lucide-react';
import { useState } from 'react';

import type { CameraConfig } from '../../app/boot';
import { registerDebugTab } from '../../ui/debugPanel';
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

interface WuwaStage {
  characters: WuwaCharacterEntry[];
  selected: string;
  entity?: Entity;
}

const stage: WuwaStage = { characters: [], selected: '' };

export async function createWuwaStage(world: World): Promise<void> {
  sceneSettings.clearColor = [0.06, 0.06, 0.065];
  applyFloorSettings();

  const manifestUrl = new URL(import.meta.env.VITE_WUWA_MANIFEST, window.location.href).href;
  const response = await fetch(manifestUrl);
  if (!response.ok) {
    throw new Error(`[wuwa] manifest ${manifestUrl}: ${response.status} ${response.statusText}`);
  }
  stage.characters = wuwaCharacters((await response.json()) as WuwaAssetManifest, manifestUrl);
  if (stage.characters.length === 0) {
    console.warn('[wuwa] the asset set holds no character: cook one as assets/wuwa/<id>/<id>.glb');
  } else {
    const requested = new URLSearchParams(window.location.search).get('character');
    const first = stage.characters.find(({ id }) => id === requested) ?? stage.characters[0];
    await showCharacter(world, first.id);
  }

  registerDebugTab({
    id: 'wuwa',
    label: 'Wuwa',
    render: () => <CharacterPicker world={world} />,
  });
}

async function showCharacter(world: World, id: string): Promise<void> {
  const character = stage.characters.find((entry) => entry.id === id);
  if (!character) throw new Error(`[wuwa] no character "${id}" in the asset set`);
  const assetId = `wuwa_${character.id}`;
  await AssetLoader.loadAssets([
    { type: 'gltf_model_url', url: character.model, assetId, priority: 'high' },
  ]);

  if (stage.entity) world.removeEntity(stage.entity);
  const entity = world.createEntity('object');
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
  stage.entity = entity;
  stage.selected = id;
}

function CharacterPicker({ world }: { world: World }) {
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState(stage.selected);
  if (stage.characters.length === 0) {
    return <div className="hgrp-readout-pill">No character cooked into assets/wuwa</div>;
  }
  const needle = query.trim().toLowerCase();
  return (
    <Command shouldFilter={false}>
      <div className="hgrp-cmdk-input-wrap">
        <Search size={14} />
        <Command.Input
          value={query}
          onValueChange={setQuery}
          className="hgrp-cmdk-input"
          placeholder="Search characters…"
        />
      </div>
      <Command.List className="hgrp-cmdk-list">
        <Command.Empty className="hgrp-cmdk-empty">No matching character</Command.Empty>
        {stage.characters
          .filter(({ id }) => id.toLowerCase().includes(needle))
          .map(({ id }) => (
            <Command.Item
              key={id}
              value={id}
              className={`hgrp-cmdk-item${id === selected ? ' active' : ''}`}
              onSelect={() => {
                setSelected(id);
                void showCharacter(world, id);
              }}
            >
              <span className="hgrp-clip-trigger-name">{id}</span>
            </Command.Item>
          ))}
      </Command.List>
    </Command>
  );
}
