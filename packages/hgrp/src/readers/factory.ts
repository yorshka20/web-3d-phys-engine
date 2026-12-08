import type { BuildingDef, BuildingRole, FactoryRules, ItemDef, RecipeDef } from '@factory/rules';
import {
  HGRP_FACTORY_BUILDING_TYPE,
  HGRP_ITEM_PHASE,
  type HGRPFactoryBuilding,
  type HGRPFactoryCatalog,
  type HGRPFactoryPort,
  type HGRPFactoryRecipe,
  type HGRPFactoryStack,
} from '../formats/factory';

// The factory catalog in the simulation's vocabulary. Every building with an item or power role
// takes part: a miner or pump mines what its table yields straight into the depot (it has no
// belt ports; a pump's fluid also leaves by its pipe port), the hub, sub-hubs, loaders and
// unloaders are doors of the depot, a storage holds `capacity` stacks and sends them into the
// depot every `msTransfer`, a fluid container is a storage of one `capacity`-unit slot, a
// crafter's recipes are those of its mode groups whose fluids it has pipe ports for, a station
// burns the fuels, a pole joins a grid. A new machine in the data needs no code here.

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

export interface FactoryRulesOptions {
  /**
   * Power: stations, poles, what buildings draw and hubs give. Off, every building works
   * without a grid and the power buildings are left out.
   */
  readonly power?: boolean;
}

export function readFactoryRules(
  catalog: HGRPFactoryCatalog,
  options: FactoryRulesOptions = {},
): FactoryRules {
  const power = options.power ?? false;
  const solid = (item: string) => catalog.items[item]?.phase === HGRP_ITEM_PHASE.solid;
  if (catalog.pipe.volume !== 1)
    throw new Error(`[hgrp] factory pipes hold ${catalog.pipe.volume} units a cell, not 1`);
  const recipesByGroup = new Map<string, [string, HGRPFactoryRecipe][]>();
  for (const [id, recipe] of Object.entries(catalog.recipes)) {
    const list = recipesByGroup.get(recipe.group) ?? [];
    list.push([id, recipe]);
    recipesByGroup.set(recipe.group, list);
  }
  for (const list of recipesByGroup.values()) list.sort((a, b) => a[1].sort - b[1].sort);

  const buildings = new Map<string, BuildingDef>();
  const recipes = new Map<string, RecipeDef>();
  const used = new Set<string>();
  for (const [id, building] of Object.entries(catalog.buildings)) {
    const def = buildingDef(
      catalog,
      id,
      building,
      roleOf(catalog, id, recipesByGroup, solid, power),
      power,
    );
    if (!def) continue;
    buildings.set(id, def);
    const role = def.role;
    if (role?.kind === 'crafter') {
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
    } else if (role?.kind === 'miner') {
      for (const s of role.yields) {
        used.add(s.item);
        if (s.consume) used.add(s.consume.item);
      }
    } else if (role?.kind === 'generator') {
      for (const fuel of role.fuels) used.add(fuel.item);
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
    pipe: { msPerCell: catalog.pipe.msPerRound },
    depotLimit: DEPOT_LIMIT,
  };
}

function roleOf(
  catalog: HGRPFactoryCatalog,
  id: string,
  recipesByGroup: ReadonlyMap<string, [string, HGRPFactoryRecipe][]>,
  solid: (item: string) => boolean,
  power: boolean,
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
  const tank = catalog.tanks[id];
  if (tank) return { kind: 'storage', slots: 1, slotLimit: tank.capacity };
  const station = power ? catalog.power.stations[id] : undefined;
  if (station) {
    return {
      kind: 'generator',
      fuels: Object.entries(catalog.power.fuels).map(([item, fuel]) => ({
        item,
        power: fuel.power,
        burnMs: fuel.rounds * station.msPerRound,
      })),
    };
  }
  const crafter = catalog.crafters[id];
  if (crafter) {
    const { pipeInputs, pipeOutputs } = catalog.buildings[id];
    const fits = (stacks: HGRPFactoryStack[], pipes: unknown[]) =>
      pipes.length > 0 || stacks.every((s) => solid(s.item));
    const recipes = crafter.modes.flatMap(({ group }) =>
      (recipesByGroup.get(group) ?? [])
        .filter(([, r]) => fits(r.inputs, pipeInputs) && fits(r.outputs, pipeOutputs))
        .map(([r]) => r),
    );
    return recipes.length ? { kind: 'crafter', recipes } : undefined;
  }
  return undefined;
}

/**
 * A building's role, its ports and its components: miners and pumps send every round's yield into
 * the depot (they have no belt ports, only pipe ports), storage boxes their contents every
 * `msTransfer`; poles join grids;
 * power is what a building draws while it works and what a hub gives. Undefined for a building
 * that takes no part.
 */
function buildingDef(
  catalog: HGRPFactoryCatalog,
  id: string,
  building: HGRPFactoryBuilding,
  role: BuildingRole | undefined,
  power: boolean,
): BuildingDef | undefined {
  const pole = power ? catalog.power.poles[id] : undefined;
  if (!role && !pole) return undefined;
  const transferMs =
    catalog.miners[id]?.msPerRound ??
    catalog.pumps[id]?.msPerRound ??
    catalog.storages[id]?.msTransfer;
  const use = power && building.needPower && building.power > 0 ? building.power : 0;
  const supply = power ? (catalog.power.hubs[id]?.generate ?? 0) : 0;
  const port = (pipe: boolean) => (p: HGRPFactoryPort) => ({
    cell: p.cell,
    dir: p.dir,
    ...(pipe && { pipe }),
  });
  const beltOutputs = role?.kind === 'miner' ? [] : building.outputs;
  return {
    id,
    footprint: building.footprint,
    inputs: [...building.inputs.map(port(false)), ...building.pipeInputs.map(port(true))],
    outputs: [...beltOutputs.map(port(false)), ...building.pipeOutputs.map(port(true))],
    ...(role && { role }),
    ...(transferMs && { transfer: { periodMs: transferMs } }),
    ...((use || supply) && {
      power: { ...(use && { use }), ...(supply && { supply }) },
    }),
    ...(pole && { pole: { reach: pole.reach, ...(pole.cover && { cover: pole.cover }) } }),
  };
}
