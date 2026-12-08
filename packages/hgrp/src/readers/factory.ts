import type { BuildingDef, BuildingRole, FactoryRules, ItemDef, RecipeDef } from '@factory/rules';
import {
  HGRP_ITEM_PHASE,
  type HGRPFactoryBuilding,
  type HGRPFactoryCatalog,
  type HGRPFactoryRecipe,
} from '../formats/factory';

// The factory catalog in the simulation's vocabulary. Every building with an item role takes
// part: a crafter's recipes are those of its mode groups whose every item rides belts, a miner
// mines what its table yields, a storage holds `capacity` stacks. A new machine in the data
// needs no code here.

/** Milliseconds per `progressRound` unit of a recipe. */
const MS_PER_PROGRESS_ROUND = 1000;

export function readFactoryRules(catalog: HGRPFactoryCatalog): FactoryRules {
  const solid = (item: string) => catalog.items[item]?.phase === HGRP_ITEM_PHASE.solid;
  const recipesByGroup = new Map<string, [string, HGRPFactoryRecipe][]>();
  for (const [id, recipe] of Object.entries(catalog.recipes)) {
    if (![...recipe.inputs, ...recipe.outputs].every((s) => solid(s.item))) continue;
    const list = recipesByGroup.get(recipe.group) ?? [];
    list.push([id, recipe]);
    recipesByGroup.set(recipe.group, list);
  }
  for (const list of recipesByGroup.values()) list.sort((a, b) => a[1].sort - b[1].sort);

  const buildings = new Map<string, BuildingDef>();
  const recipes = new Map<string, RecipeDef>();
  const used = new Set<string>();
  for (const [id, building] of Object.entries(catalog.buildings)) {
    const role = roleOf(catalog, id, recipesByGroup);
    if (!role) continue;
    buildings.set(id, buildingDef(id, building, role));
    if (role.kind === 'crafter') {
      for (const recipeId of role.recipes) {
        const recipe = catalog.recipes[recipeId];
        recipes.set(recipeId, {
          id: recipeId,
          inputs: recipe.inputs,
          outputs: recipe.outputs,
          durationMs: recipe.progressRound * MS_PER_PROGRESS_ROUND,
        });
        for (const s of [...recipe.inputs, ...recipe.outputs]) used.add(s.item);
      }
    } else if (role.kind === 'miner') {
      for (const s of role.yields) used.add(s.item);
    }
  }
  const items = new Map<string, ItemDef>();
  for (const [id, item] of Object.entries(catalog.items)) {
    if (item.phase === HGRP_ITEM_PHASE.solid) items.set(id, { id, stackLimit: item.stackLimit });
  }
  for (const id of used) {
    if (!items.has(id)) throw new Error(`[hgrp] factory item ${id} is used but not in the catalog`);
  }
  return { buildings, recipes, items, belt: { msPerCell: catalog.belt.msPerRound } };
}

function roleOf(
  catalog: HGRPFactoryCatalog,
  id: string,
  recipesByGroup: ReadonlyMap<string, [string, HGRPFactoryRecipe][]>,
): BuildingRole | undefined {
  const crafter = catalog.crafters[id];
  if (crafter) {
    const recipes = crafter.modes.flatMap(({ group }) =>
      (recipesByGroup.get(group) ?? []).map(([r]) => r),
    );
    return recipes.length ? { kind: 'crafter', recipes } : undefined;
  }
  const miner = catalog.miners[id];
  if (miner) {
    return {
      kind: 'miner',
      periodMs: miner.msPerRound,
      mineCell: miner.mineCell,
      yields: miner.yields,
    };
  }
  const storage = catalog.storages[id];
  if (storage) return { kind: 'storage', slots: storage.capacity };
  return undefined;
}

function buildingDef(id: string, building: HGRPFactoryBuilding, role: BuildingRole): BuildingDef {
  return {
    id,
    footprint: building.footprint,
    inputs: building.inputs.map((p) => ({ cell: p.cell, dir: p.dir })),
    outputs: building.outputs.map((p) => ({ cell: p.cell, dir: p.dir })),
    role,
  };
}
