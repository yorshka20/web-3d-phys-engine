import { VatPlayback } from '@animation/vat/playback';
import {
  beltCellsPerSecond,
  type BuildingHandle,
  type FactoryGraph,
  type FactoryWorld,
  pipeCellsPerSecond,
  STATUS_WORKING,
} from '@factory/index';
import {
  encodeInstanceEmission,
  type InstanceBatch,
  type InstanceRecords,
} from '@renderer/frame/types';
import {
  FactoryComponent,
  type FactoryLight,
  type FactoryMeshPart,
  type FactoryVisuals,
} from '../../components/factory/FactoryComponent';
import type { InstanceStream } from '@renderer/frame/factory';
import { InstanceRenderComponent } from '../../components/rendering/InstanceRenderComponent';
import { SystemPriorities } from '../../constants/systemPriorities';
import { Entity } from '../../core/ecs/Entity';
import { System } from '../../core/ecs/System';
import { cargoIconCells, factoryJob, fluidTints } from './factoryJob';
import { type DrawnBuilding, PartBatches, sceneInstances } from './factoryInstances';

// A placement not made yet is drawn see-through in one of these tints (rgb, opacity), and the
// selection over itself in the last
const GHOST: InstanceBatch['ghost'] = [1, 1, 1, 0.45];
const GHOST_BLOCKED: InstanceBatch['ghost'] = [1, 0.25, 0.2, 0.45];
const GHOST_SELECTED: InstanceBatch['ghost'] = [0.2, 0.5, 1, 0.5];

// How far over a crafter's top the centre of its recipe icon floats
const RECIPE_LIFT = 0.9;
// How far past a building's footprint toward the camera its name stands, so the building does
// not hide it
const NAME_CLEARANCE = 0.3;

interface Drawn {
  layoutVersion: number;
  readonly layout: PartBatches;
  readonly preview: PartBatches;
  readonly selection: PartBatches;
  /** Recipe and mined item icons, building names */
  readonly labels: PartBatches;
  /** Where each placed building with a machine animation stands in it. */
  readonly playbacks: Map<BuildingHandle, VatPlayback>;
  /** Seconds the factory has run while drawn: the clock its lights blink by. */
  clock: number;
  /** Each placed building's light this frame, as MESH_INSTANCE params.zw. */
  readonly glows: Map<BuildingHandle, readonly [number, number]>;
}

// A flashing light eases to its flash colour and back once a period
function lightAt(light: FactoryLight, clock: number): readonly [number, number] {
  let [r, g, b] = light.color;
  if (light.flash) {
    const t = 0.5 - 0.5 * Math.cos((2 * Math.PI * clock) / light.flash.period);
    const [fr, fg, fb] = light.flash.color;
    r += (fr - r) * t;
    g += (fg - g) * t;
    b += (fb - b) * t;
  }
  return encodeInstanceEmission(r, g, b);
}

/**
 * Draws each factory with instance batches, one per mesh part: the buildings and belt pieces
 * rebuilt when the layout changes, the placement preview every frame, and the belt items from
 * the stream the GPU tick writes. Hands the frame's ticks to the GPU (FactoryComponent.job).
 */
export class FactoryRenderSystem extends System {
  private readonly drawn = new Map<number, Drawn>();
  private readonly iconCells = new WeakMap<FactoryGraph, Int32Array>();
  private readonly tints = new WeakMap<FactoryGraph, Int32Array>();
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

  private tintsOf(graph: FactoryGraph, tints: FactoryVisuals['pipe']['tint']): Int32Array {
    let table = this.tints.get(graph);
    if (!table) {
      table = fluidTints(graph, tints);
      this.tints.set(graph, table);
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
  // started last; over each miner, what it mines; in the middle of every building, its name
  private labelInstances(factory: FactoryWorld, visuals: FactoryVisuals, out: PartBatches): void {
    out.clear();
    const { graph, state, layout } = factory;
    for (const building of layout.buildings.values()) {
      const cell = visuals.names.cell.get(building.def.id);
      if (cell === undefined) continue;
      const x = building.x + (building.width - 1) / 2;
      const z = building.z + (building.depth - 1) / 2;
      const y = this.heightOf(visuals, building.def.id) / 2;
      const toward = Math.hypot(building.width, building.depth) / 2 + NAME_CLEARANCE;
      out.of(visuals.names.part).pushFacing(x, y, z, cell, toward);
    }
    graph.buildings.forEach((building, b) => {
      let item: string | undefined;
      if (building.def.role?.kind === 'miner') {
        item = layout.minedYield(building).item;
      } else {
        const recipe = state.pinnedRecipe[b] >= 0 ? state.pinnedRecipe[b] : state.lastRecipe[b];
        if (recipe < 0) return;
        item = layout.rules.recipes.get(graph.recipes[recipe])?.outputs[0]?.item;
      }
      const cell = item === undefined ? undefined : visuals.cargo.iconCell.get(item);
      if (cell === undefined) return;
      const x = building.x + (building.width - 1) / 2;
      const z = building.z + (building.depth - 1) / 2;
      const y = this.heightOf(visuals, building.def.id) + RECIPE_LIFT;
      out.of(visuals.recipe).push(x, y, z, 0, 1, cell);
    });
  }

  // Advance each placed building's animation toward what its simulated status asks for
  private animate(factory: FactoryWorld, visuals: FactoryVisuals, drawn: Drawn, seconds: number) {
    const { graph, state, layout } = factory;
    for (const handle of drawn.playbacks.keys()) {
      if (!layout.buildings.has(handle)) drawn.playbacks.delete(handle);
    }
    graph.buildings.forEach((building, b) => {
      const animation = visuals.animations.get(building.def.id);
      if (!animation) return;
      let playback = drawn.playbacks.get(building.handle);
      if (!playback) {
        playback = new VatPlayback(animation);
        drawn.playbacks.set(building.handle, playback);
      }
      playback.request(state.status[b] === STATUS_WORKING ? 'open' : 'close');
      playback.advance(seconds);
    });
  }

  // Light each placed building for its simulated status
  private illuminate(
    factory: FactoryWorld,
    visuals: FactoryVisuals,
    drawn: Drawn,
    seconds: number,
  ) {
    const { graph, state } = factory;
    drawn.clock += seconds;
    drawn.glows.clear();
    graph.buildings.forEach((building, b) => {
      const light = visuals.lights.get(building.def.id)?.get(state.status[b]);
      if (light) drawn.glows.set(building.handle, lightAt(light, drawn.clock));
    });
  }

  private frameOf(visuals: FactoryVisuals, drawn: Drawn, building: DrawnBuilding): number {
    const playback =
      building.handle === undefined ? undefined : drawn.playbacks.get(building.handle);
    if (playback) return playback.frame();
    const animation = visuals.animations.get(building.def.id);
    return animation?.states.get(animation.initial)?.start ?? 0;
  }

  update(deltaTime: number): void {
    for (const entity of this.world.getEntitiesWithComponents([
      FactoryComponent,
      InstanceRenderComponent,
    ])) {
      const component = entity.tryGetComponent(FactoryComponent)!;
      const { factory, visuals, preview, selection } = component;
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
          selection: new PartBatches(),
          labels: new PartBatches(),
          playbacks: new Map(),
          clock: 0,
          glows: new Map(),
        };
        this.drawn.set(entity.numericId, drawn);
      }
      if (drawn.layoutVersion !== factory.layout.version) {
        const { buildings, belts, pipes } = factory.layout;
        sceneInstances(
          { buildings: buildings.values(), belts: [...belts.values(), ...pipes.values()] },
          visuals,
          drawn.layout,
        );
        drawn.layoutVersion = factory.layout.version;
      }
      sceneInstances(preview ?? { buildings: [], belts: [] }, visuals, drawn.preview);
      sceneInstances(selection ?? { buildings: [], belts: [] }, visuals, drawn.selection);
      this.labelInstances(factory, visuals, drawn.labels);
      const seconds = component.paused ? 0 : deltaTime;
      this.animate(factory, visuals, drawn, seconds);
      this.illuminate(factory, visuals, drawn, seconds);
      const frameOf = (building: DrawnBuilding) => this.frameOf(visuals, drawn, building);
      for (const batches of [drawn.layout, drawn.preview, drawn.selection]) {
        for (const instances of batches.parts.values()) {
          const { vat, emission } = instances.part;
          if (vat) instances.animate(frameOf);
          if (emission) {
            const rest = encodeInstanceEmission(...emission.rest);
            const glows = drawn.glows;
            instances.illuminate((building) =>
              building.handle === undefined ? rest : (glows.get(building.handle) ?? rest),
            );
          }
        }
      }

      const cargoParts = visuals.cargo.parts;
      const fluidParts = visuals.pipe.fluid;
      const job = factoryJob(entity.numericId, component, (graph) => ({
        cargo: {
          stream: {
            key: `${entity.id}:cargo`,
            entityId: entity.numericId,
            capacity: graph.itemPoolSize,
            draws: cargoParts.length,
          },
          iconCell: this.iconCellsOf(graph, visuals.cargo.iconCell),
          height: visuals.cargo.height,
        },
        fluid: {
          stream: {
            key: `${entity.id}:fluid`,
            entityId: entity.numericId,
            // A corner cell is two tubes
            capacity: factory.layout.pipes.size * 2,
            draws: fluidParts.length,
          },
          tint: this.tintsOf(graph, visuals.pipe.tint),
          height: visuals.pipe.height,
          radius:
            visuals.pipe.fluidScale *
            Math.max(0, ...fluidParts.map((part) => part.geometryData.bounds.max[0])),
          scale: visuals.pipe.fluidScale,
        },
      }));
      component.job = job;

      // Belts and pipes run V 0..1 along each cell, so cells per second are V units per second:
      // their arrows move with what they carry
      const belt = beltCellsPerSecond(factory.graph);
      const pipe = pipeCellsPerSecond(factory.graph);
      const glass = new Set(visuals.pipe.glass);
      const carry: Carry = (part) => (glass.has(part) ? pipe : belt);
      const streamed = (
        group: string,
        parts: readonly FactoryMeshPart[],
        records: { stream: InstanceStream },
      ) =>
        parts.map((part, draw) =>
          batchOf(entity, `${group}:${draw}`, part, {
            kind: 'stream',
            stream: records.stream,
            draw,
          }),
        );
      render.batches = [
        // The fluid before the glass around it, both blended
        ...streamed('fluid', fluidParts, job.fluid),
        ...batchesOf(entity, 'layout', drawn.layout, {}, carry),
        ...batchesOf(entity, 'label', drawn.labels, {}),
        ...streamed('cargo', cargoParts, job.cargo),
        ...batchesOf(entity, 'selection', drawn.selection, { ghost: GHOST_SELECTED }, carry),
        ...batchesOf(
          entity,
          'preview',
          drawn.preview,
          { ghost: preview?.blocked ? GHOST_BLOCKED : GHOST },
          carry,
        ),
      ];
    }
  }
}

/** How fast a part's surface carries what lies on it (InstanceBatch.carrySpeed). */
type Carry = (part: FactoryMeshPart) => number | undefined;

function batchesOf(
  entity: Entity,
  group: string,
  parts: PartBatches,
  look: Pick<InstanceBatch, 'ghost'>,
  carry?: Carry,
): InstanceBatch[] {
  const batches: InstanceBatch[] = [];
  for (const [key, { part, instances, count }] of parts.parts) {
    if (count === 0) continue;
    batches.push({
      ...batchOf(entity, `${group}:${key}`, part, { kind: 'upload', count, data: instances }),
      ...look,
      carrySpeed: carry?.(part),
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
    vat: part.vat,
    emission: part.emission?.look,
    records,
  };
}
