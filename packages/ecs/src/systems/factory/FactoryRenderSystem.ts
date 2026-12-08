import type { FactoryGraph } from '@factory/index';
import type { InstanceBatch, InstanceRecords } from '@renderer/frame/types';
import { FactoryComponent, type FactoryMeshPart } from '../../components/factory/FactoryComponent';
import { InstanceRenderComponent } from '../../components/rendering/InstanceRenderComponent';
import { SystemPriorities } from '../../constants/systemPriorities';
import { Entity } from '../../core/ecs/Entity';
import { System } from '../../core/ecs/System';
import { cargoIconCells, factoryJob } from './factoryJob';
import { PartBatches, sceneInstances } from './factoryInstances';

// A placement not made yet is drawn see-through in one of these tints (rgb, opacity)
const GHOST: InstanceBatch['ghost'] = [0.35, 0.8, 1, 0.45];
const GHOST_BLOCKED: InstanceBatch['ghost'] = [1, 0.25, 0.2, 0.45];

interface Drawn {
  layoutVersion: number;
  readonly layout: PartBatches;
  readonly preview: PartBatches;
}

/**
 * Draws each factory with instance batches, one per mesh part: the buildings and belt pieces
 * rebuilt when the layout changes, the placement preview every frame, and the belt items from
 * the stream the GPU tick writes. Hands the frame's ticks to the GPU (FactoryComponent.job).
 */
export class FactoryRenderSystem extends System {
  private readonly drawn = new Map<number, Drawn>();
  private readonly iconCells = new WeakMap<FactoryGraph, Int32Array>();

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
        drawn = { layoutVersion: -1, layout: new PartBatches(), preview: new PartBatches() };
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

      // The belts' surface flows as fast as the items they carry
      const flowSpeed = factory.speed.belt;
      render.batches = [
        ...batchesOf(entity, 'layout', drawn.layout, { flowSpeed }),
        ...cargoParts.map((part, draw) =>
          batchOf(entity, `cargo:${draw}`, part, {
            kind: 'stream',
            stream: job.cargo.stream,
            draw,
          }),
        ),
        ...batchesOf(entity, 'preview', drawn.preview, {
          flowSpeed,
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
  look: Pick<InstanceBatch, 'ghost' | 'flowSpeed'>,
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
