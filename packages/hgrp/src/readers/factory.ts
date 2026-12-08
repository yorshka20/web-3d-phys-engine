import type { BuildingDef, BuildingRole, FactoryRules, ItemDef, RecipeDef } from '@factory/rules';
import {
  HGRP_FACTORY_BUILDING_TYPE,
  HGRP_ITEM_PHASE,
  type HGRPFactoryBuilding,
  type HGRPFactoryCatalog,
  type HGRPFactoryRecipe,
} from '../formats/factory';

// The factory catalog in the simulation's vocabulary. Every building with an item role takes
// part: a miner or pump mines what its table yields, the hub, sub-hubs, loaders and unloaders
// are doors of the depot, a storage holds `capacity` stacks, a crafter's recipes are those of
// its mode groups whose every item rides belts. A new machine in the data needs no code here.

/** Milliseconds per `progressRound` unit of a recipe. */
const MS_PER_PROGRESS_ROUND = 1000;

/** Liquid a pump draws per round: its table gives no amount. */
const PUMP_UNITS_PER_ROUND = 1;

/** The most of one item the depot holds (a project rule, not game data). */
const DEPOT_LIMIT = 100_000;

const DEPOT_DOOR_TYPES: ReadonlySet<number> = new Set([
  HGRP_FACTORY_BUILDING_TYPE.hub,
  HGRP_FACTORY_BUILDING_TYPE.subHub,
  HGRP_FACTORY_BUILDING_TYPE.loader,
  HGRP_FACTORY_BUILDING_TYPE.unloader,
]);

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
      for (const s of role.yields) {
        used.add(s.item);
        if (s.consume) used.add(s.consume.item);
      }
    }
  }
  const items = new Map<string, ItemDef>();
  for (const [id, item] of Object.entries(catalog.items)) {
    items.set(id, { id, stackLimit: item.stackLimit, solid: solid(id) });
  }
  for (const id of used) {
    if (!items.has(id)) throw new Error(`[hgrp] factory item ${id} is used but not in the catalog`);
  }
  return {
    buildings,
    recipes,
    items,
    belt: { msPerCell: catalog.belt.msPerRound },
    depotLimit: DEPOT_LIMIT,
  };
}

function roleOf(
  catalog: HGRPFactoryCatalog,
  id: string,
  recipesByGroup: ReadonlyMap<string, [string, HGRPFactoryRecipe][]>,
): BuildingRole | undefined {
  // Miners and pumps first: the crafter table also lists them, with no recipes
  const miner = catalog.miners[id];
  if (miner) return { kind: 'miner', periodMs: miner.msPerRound, yields: miner.yields };
  const pump = catalog.pumps[id];
  if (pump) {
    return {
      kind: 'miner',
      periodMs: pump.msPerRound,
      yields: pump.liquids.map((item) => ({ item, count: PUMP_UNITS_PER_ROUND })),
    };
  }
  if (DEPOT_DOOR_TYPES.has(catalog.buildings[id].type)) return { kind: 'depot' };
  const storage = catalog.storages[id];
  if (storage) return { kind: 'storage', slots: storage.capacity };
  const crafter = catalog.crafters[id];
  if (crafter) {
    const recipes = crafter.modes.flatMap(({ group }) =>
      (recipesByGroup.get(group) ?? []).map(([r]) => r),
    );
    return recipes.length ? { kind: 'crafter', recipes } : undefined;
  }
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
