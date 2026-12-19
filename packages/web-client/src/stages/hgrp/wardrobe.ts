import type { World } from '@ecs/core/ecs/World';
import { MeshRenderComponent } from '@ecs/components/rendering/render/MeshRenderComponent';
import { preloadEntities } from '@ecs/systems/rendering/preload';
import { dressHGRPCharacter, loadHGRPWardrobeModel } from '@hgrp/prefabs/dress';
import { hgrpContent, type HGRPStageCharacter } from './characters';

// The characters whose change of clothes is still loading
const pending = new Set<HGRPStageCharacter>();

export const isHGRPWardrobePending = (character: HGRPStageCharacter) => pending.has(character);

/**
 * Wears the item given for each slot named ('' empties the slot), loading the models the items
 * come from first; what the other slots hold stays. The last change asked for is the one drawn:
 * an earlier one still loading gives way.
 */
export async function wearHGRPItems(
  world: World,
  character: HGRPStageCharacter,
  change: Readonly<Record<string, string>>,
  onChange: () => void,
): Promise<void> {
  const wardrobe = character.wardrobe;
  if (!wardrobe) throw new Error(`[hgrp] ${character.label} has no wardrobe`);
  const outfit: Record<string, string> = { ...wardrobe.outfit };
  for (const [slot, item] of Object.entries(change)) {
    if (item) outfit[slot] = item;
    else delete outfit[slot];
  }
  const sourceOf = new Map(wardrobe.catalog.map((entry) => [entry.id, entry.source]));
  const sources = new Set(
    Object.values(outfit).map((item) => {
      const source = sourceOf.get(item);
      if (source === undefined) throw new Error(`[hgrp] the wardrobe has no item ${item}`);
      return source;
    }),
  );
  wardrobe.outfit = outfit;
  const current = () => character.wardrobe === wardrobe && wardrobe.outfit === outfit;
  pending.add(character);
  onChange();
  try {
    const missing = [...sources].filter((source) => !wardrobe.models.has(source));
    const loaded = await Promise.all(
      missing.map((source) => loadHGRPWardrobeModel(hgrpContent(), wardrobe, source, 'high')),
    );
    if (!current()) return;
    dressHGRPCharacter(wardrobe, outfit);
    const entities = loaded.map((model) => model.source.entity);
    await preloadEntities(entities);
    for (const entity of entities) {
      entity.getComponent<MeshRenderComponent>(MeshRenderComponent.componentName).visible = true;
    }
  } finally {
    if (current()) pending.delete(character);
    onChange();
  }
}
