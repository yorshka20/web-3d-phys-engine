import type { BuildingHandle, PlacedBuilding } from './layout';
import type { BuildingRole, FactoryRules, ItemId } from './rules';
import { STATUS_BLOCKED, STATUS_UNPOWERED, STATUS_WORKING } from './state';
import type { FactoryWorld } from './world';

export type FactoryStatus = 'idle' | 'working' | 'blocked' | 'unpowered';

const STATUS_NAMES = {
  [STATUS_WORKING]: 'working',
  [STATUS_BLOCKED]: 'blocked',
  [STATUS_UNPOWERED]: 'unpowered',
} as const satisfies Record<number, FactoryStatus>;

export interface FactoryOutputPort {
  /** A depot door's: the item the port gives, null for none; any other building's: the one item it sends, null for any */
  readonly item: ItemId | null;
  readonly pipe: boolean;
  /** What the building makes that the port can carry; empty for a depot door, which gives what the depot holds */
  readonly choices: readonly ItemId[];
}

export interface FactorySlot {
  readonly input: boolean;
  /** Null for a storage slot holding nothing */
  readonly item: ItemId | null;
  readonly count: number;
  readonly limit: number;
  /** An input slot with a fixed item, which the depot can fill */
  readonly fillable: boolean;
}

/** A placed building's settings and running state, read out of the world's graph and state. */
export interface FactoryInspection {
  readonly handle: BuildingHandle;
  readonly building: string;
  /** Absent for a building that only has components (a power pole) */
  readonly role?: BuildingRole['kind'];
  readonly status: FactoryStatus;
  readonly recipe?: string;
  /** Of the running recipe or mining period, 0..1 */
  readonly progress: number;
  readonly recipes: readonly string[];
  readonly pinned?: string;
  /** A miner's: what it can mine, and what it mines */
  readonly yields: readonly ItemId[];
  readonly mined?: ItemId;
  /** Its output ports, in the building's port order */
  readonly outputs: readonly FactoryOutputPort[];
  /** Its slots in order, inputs first: what each holds, and how much it takes */
  readonly slots: readonly FactorySlot[];
  /** The power grid the building is part of: what it gives and what its working members draw */
  readonly grid?: { readonly supply: number; readonly demand: number };
  /** A generator's burning fuel */
  readonly fuel?: ItemId;
  /** The transfer component's clock toward its next send into the depot, 0..1 */
  readonly transfer?: number;
}

/** What a building makes: its recipes' outputs, or what it can mine. */
export function buildingProducts(rules: FactoryRules, building: PlacedBuilding): Set<ItemId> {
  const role = building.def.role;
  const items = new Set<ItemId>();
  if (role?.kind === 'crafter') {
    for (const id of role.recipes)
      for (const s of rules.recipes.get(id)!.outputs) items.add(s.item);
  } else if (role?.kind === 'miner') {
    for (const y of role.yields) items.add(y.item);
  }
  return items;
}

/**
 * The building `handle` as it stands; undefined when there is none, or it is placed and not
 * compiled yet. Output choices come in `order`.
 */
export function inspectBuilding(
  factory: FactoryWorld,
  handle: BuildingHandle,
  order: (a: ItemId, b: ItemId) => number = () => 0,
): FactoryInspection | undefined {
  const building = factory.layout.buildings.get(handle);
  if (!building) return undefined;
  const index = factory.buildingIndex(handle);
  if (index < 0) return undefined;
  const { graph, state, layout, rules } = factory;
  const role = building.def.role;
  const recipeIndex = state.activeRecipe[index];
  const recipe = recipeIndex >= 0 ? graph.recipes[recipeIndex] : undefined;
  const fuelIndex = state.fuel[index];
  const duration =
    role?.kind === 'miner'
      ? graph.minerPeriod[index]
      : role?.kind === 'generator'
        ? fuelIndex >= 0
          ? graph.fuelMs[fuelIndex]
          : 0
        : recipe
          ? graph.recipeDuration[recipeIndex]
          : 0;
  const pinnedIndex = state.pinnedRecipe[index];
  const grid = graph.gridOf[index];
  const products = role?.kind === 'depot' ? [] : [...buildingProducts(rules, building)].sort(order);
  return {
    handle,
    building: building.def.id,
    role: role?.kind,
    status: STATUS_NAMES[state.status[index] as keyof typeof STATUS_NAMES] ?? 'idle',
    recipe,
    progress: duration > 0 ? Math.min(1, state.progress[index] / duration) : 0,
    recipes: role?.kind === 'crafter' ? role.recipes : [],
    pinned: pinnedIndex >= 0 ? graph.recipes[pinnedIndex] : undefined,
    yields: role?.kind === 'miner' ? role.yields.map((y) => y.item) : [],
    mined: role?.kind === 'miner' ? layout.minedYield(building).item : undefined,
    outputs: building.def.outputs.map((def, port) => ({
      item: layout.outputItem(building, port),
      pipe: !!def.pipe,
      choices: products.filter((item) => layout.canOutput(building, port, item)),
    })),
    slots: Array.from({ length: graph.inSlotCount[index] + graph.outSlotCount[index] }, (_, i) => {
      const slot = graph.slotStart[index] + i;
      const item = state.slotItem[slot];
      return {
        input: i < graph.inSlotCount[index],
        item: item >= 0 ? graph.items[item] : null,
        count: item >= 0 ? state.slotCount[slot] : 0,
        limit: graph.slotLimit[index] || (item >= 0 ? graph.stackLimit[item] : 0),
        fillable: i < graph.inSlotCount[index] && graph.slotItemInit[slot] >= 0,
      };
    }),
    grid:
      grid >= 0 ? { supply: state.gridSupply[grid], demand: state.gridDemand[grid] } : undefined,
    transfer:
      graph.transferMs[index] > 0
        ? state.transferTimer[index] / graph.transferMs[index]
        : undefined,
    fuel:
      fuelIndex >= 0
        ? graph.items[state.slotItem[graph.slotStart[index] + fuelIndex - graph.fuelStart[index]]]
        : undefined,
  };
}
