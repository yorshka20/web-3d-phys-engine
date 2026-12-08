import { beltCellsPerSecond, type FactoryGraph, type FactoryWorld } from '@factory/index';
import type { InstanceBatch, InstanceRecords } from '@renderer/frame/types';
import {
  FactoryComponent,
  type FactoryMeshPart,
  type FactoryVisuals,
} from '../../components/factory/FactoryComponent';
import { InstanceRenderComponent } from '../../components/rendering/InstanceRenderComponent';
import { SystemPriorities } from '../../constants/systemPriorities';
import { Entity } from '../../core/ecs/Entity';
import { System } from '../../core/ecs/System';
import { cargoIconCells, factoryJob } from './factoryJob';
import { PartBatches, sceneInstances } from './factoryInstances';

// A placement not made yet is drawn see-through in one of these tints (rgb, opacity)
const GHOST: InstanceBatch['ghost'] = [0.35, 0.8, 1, 0.45];
const GHOST_BLOCKED: InstanceBatch['ghost'] = [1, 0.25, 0.2, 0.45];

// How far over a crafter's top the centre of its recipe icon floats
const RECIPE_LIFT = 0.9;

interface Drawn {
  layoutVersion: number;
  readonly layout: PartBatches;
  readonly preview: PartBatches;
  readonly recipes: PartBatches;
}

/**
 * Draws each factory with instance batches, one per mesh part: the buildings and belt pieces
 * rebuilt when the layout changes, the placement preview every frame, and the belt items from
 * the stream the GPU tick writes. Hands the frame's ticks to the GPU (FactoryComponent.job).
 */
export class FactoryRenderSystem extends System {
  private readonly drawn = new Map<number, Drawn>();
  private readonly iconCells = new WeakMap<FactoryGraph, Int32Array>();
  private readonly heights = new WeakMap<FactoryVisuals, Map<string, number>>();

  constructor() {
    super('FactoryRenderSystem', SystemPriorities.FACTORY_RENDER, 'render');
  }

  init(): void {
    super.init();
    this.world.onEntityRemoved.subscribe(this.forget);
  }

  onDestroy(): void {
    this.world.onEntityRemoved.unsubscribe(this.forget);
  }

  private readonly forget = (entity: Entity): void => {
    this.drawn.delete(entity.numericId);
  };

  private iconCellsOf(graph: FactoryGraph, cells: ReadonlyMap<string, number>): Int32Array {
    let table = this.iconCells.get(graph);
    if (!table) {
      table = cargoIconCells(graph, cells);
      this.iconCells.set(graph, table);
    }
    return table;
  }

  // The top of a building's meshes above the ground
  private heightOf(visuals: FactoryVisuals, building: string): number {
    let heights = this.heights.get(visuals);
    if (!heights) {
      heights = new Map();
      this.heights.set(visuals, heights);
    }
    let height = heights.get(building);
    if (height === undefined) {
      height = 0;
      for (const part of visuals.buildings.get(building) ?? []) {
        height = Math.max(height, part.geometryData.bounds.max[1]);
      }
      heights.set(building, height);
    }
    return height;
  }

  // Over each crafter, the product (first output) of its pinned recipe, else of the one it
  // started last
  private recipeInstances(factory: FactoryWorld, visuals: FactoryVisuals, out: PartBatches): void {
    out.clear();
    const { graph, state } = factory;
    graph.buildings.forEach((building, b) => {
      const recipe = state.pinnedRecipe[b] >= 0 ? state.pinnedRecipe[b] : state.lastRecipe[b];
      if (recipe < 0) return;
      const item = factory.layout.rules.recipes.get(graph.recipes[recipe])?.outputs[0]?.item;
      const cell = item === undefined ? undefined : visuals.cargo.iconCell.get(item);
      if (cell === undefined) return;
      const x = building.x + (building.width - 1) / 2;
      const z = building.z + (building.depth - 1) / 2;
      const y = this.heightOf(visuals, building.def.id) + RECIPE_LIFT;
      out.of(visuals.recipe).push(x, y, z, 0, 1, cell);
    });
  }

  update(): void {
    for (const entity of this.world.getEntitiesWithComponents([
      FactoryComponent,
      InstanceRenderComponent,
    ])) {
      const component = entity.tryGetComponent(FactoryComponent)!;
      const { factory, visuals, preview } = component;
      const render = entity.tryGetComponent(InstanceRenderComponent)!;
      if (!visuals) {
        render.batches = [];
        component.job = undefined;
        continue;
      }
      let drawn = this.drawn.get(entity.numericId);
      if (!drawn) {
        drawn = {
          layoutVersion: -1,
          layout: new PartBatches(),
          preview: new PartBatches(),
          recipes: new PartBatches(),
        };
        this.drawn.set(entity.numericId, drawn);
      }
      if (drawn.layoutVersion !== factory.layout.version) {
        const { buildings, belts } = factory.layout;
        sceneInstances(
          { buildings: buildings.values(), belts: belts.values() },
          visuals,
          drawn.layout,
        );
        drawn.layoutVersion = factory.layout.version;
      }
      sceneInstances(preview ?? { buildings: [], belts: [] }, visuals, drawn.preview);
      this.recipeInstances(factory, visuals, drawn.recipes);

      const cargoParts = visuals.cargo.parts;
      const job = factoryJob(entity.numericId, component, (graph) => ({
        stream: {
          key: `${entity.id}:cargo`,
          entityId: entity.numericId,
          capacity: graph.itemPoolSize,
          draws: cargoParts.length,
        },
        iconCell: this.iconCellsOf(graph, visuals.cargo.iconCell),
        height: visuals.cargo.height,
      }));
      component.job = job;

      // A belt's V runs 0..1 along each cell, so cells per second are V units per second
      const carrySpeed = beltCellsPerSecond(factory.graph);
      render.batches = [
        ...batchesOf(entity, 'layout', drawn.layout, { carrySpeed }),
        ...batchesOf(entity, 'recipe', drawn.recipes, {}),
        ...cargoParts.map((part, draw) =>
          batchOf(entity, `cargo:${draw}`, part, {
            kind: 'stream',
            stream: job.cargo.stream,
            draw,
          }),
        ),
        ...batchesOf(entity, 'preview', drawn.preview, {
          carrySpeed,
          ghost: preview?.blocked ? GHOST_BLOCKED : GHOST,
        }),
      ];
    }
  }
}

function batchesOf(
  entity: Entity,
  group: string,
  parts: PartBatches,
  look: Pick<InstanceBatch, 'ghost' | 'carrySpeed'>,
): InstanceBatch[] {
  const batches: InstanceBatch[] = [];
  for (const [key, { part, instances, count }] of parts.parts) {
    if (count === 0) continue;
    batches.push({
      ...batchOf(entity, `${group}:${key}`, part, { kind: 'upload', count, data: instances }),
      ...look,
    });
  }
  return batches;
}

function batchOf(
  entity: Entity,
  key: string,
  part: FactoryMeshPart,
  records: InstanceRecords,
): InstanceBatch {
  return {
    batchKey: `${entity.id}:${key}`,
    entityId: entity.numericId,
    assetId: part.assetId,
    geometryId: part.geometryId,
    geometryData: part.geometryData,
    materialKey: part.material.materialKey,
    material: part.material,
    atlas: part.atlas,
    records,
  };
}
