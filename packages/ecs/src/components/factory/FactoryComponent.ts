import type { VatAnimation } from '@animation/vat/playback';
import type {
  BuildingPlacement,
  FactorySave,
  FactoryWorld,
  ItemId,
  PlacedBelt,
  Rotation,
} from '@factory/index';
import type { FactoryJob } from '@renderer/frame/factory';
import type { InstanceAtlas, InstanceEmission, InstanceMaterial } from '@renderer/frame/types';
import type { GeometryData } from '@renderer/geometry/GeometryFactory';
import { assetRegistry } from '@renderer/webGPU/core/AssetRegistry';
import { Component } from '../../core/ecs/Component';
import type { IEntity } from '../../core/ecs/types';

/** One glTF primitive of a factory model: what an instance batch draws. */
export interface FactoryMeshPart {
  readonly assetId: string;
  readonly geometryId: string;
  readonly geometryData: GeometryData;
  readonly material: InstanceMaterial;
  /** Over the base color, one cell per instance (MESH_INSTANCE params.x) */
  readonly atlas?: InstanceAtlas;
  /**
   * The vertex animation texture the part's vertices follow (InstanceBatch.vat), at the frame
   * of its building's animation (FactoryVisuals.animations)
   */
  readonly vat?: string;
  /**
   * How the part glows from its material's emissive map (InstanceBatch.emission), and the linear
   * HDR colour of the map's red channel on a building with no light for its state
   */
  readonly emission?: { readonly look: InstanceEmission; readonly rest: FactoryColor };
}

export type FactoryColor = readonly [number, number, number];

/** What a building's emissive parts glow with in one state: linear HDR. */
export interface FactoryLight {
  readonly color: FactoryColor;
  /** Blinks toward `color` of its own, once every `period` seconds */
  readonly flash?: { readonly color: FactoryColor; readonly period: number };
}

/**
 * A belt piece's meshes, and the quarter turns that bring them into the piece frame: items
 * entering along +z. A corner piece leaves along +x (`left`, seen from above) or −x (`right`)
 * in that frame.
 */
export interface FactoryBeltPiece {
  readonly parts: readonly FactoryMeshPart[];
  readonly turn: Rotation;
}

/**
 * What the factory looks like. One cell is one metre; a cell's centre sits at its integer
 * coordinates on the ground plane. A building's meshes are in its rotation-0 frame, origin at
 * the footprint centre on the ground.
 */
export interface FactoryVisuals {
  /** The registered assets the parts draw (models, textures): held while the factory is. */
  readonly assets: readonly string[];
  readonly buildings: ReadonlyMap<string, readonly FactoryMeshPart[]>;
  /**
   * A building's machine animation, by building id: it has the states `open`, played while the
   * building works, and `close`, played while it does not
   */
  readonly animations: ReadonlyMap<string, VatAnimation>;
  /** A building's lights, by building id, then by simulated status (FactoryState.status) */
  readonly lights: ReadonlyMap<string, ReadonlyMap<number, FactoryLight>>;
  readonly belt: {
    readonly straight: FactoryBeltPiece;
    readonly left: FactoryBeltPiece;
    readonly right: FactoryBeltPiece;
  };
  readonly cargo: {
    /** Their atlases hold one cell per item icon */
    readonly parts: readonly FactoryMeshPart[];
    readonly iconCell: ReadonlyMap<ItemId, number>;
    /** Height of a cargo model's origin above the ground while it rides a belt. */
    readonly height: number;
  };
  /**
   * A pipe cell: `glass` is one cell of tube along z centred on its origin, its arrows pointing
   * +z, drawn `height` over the ground, and `fluid` what fills it while it carries a fluid, a
   * tube shrunk `fluidScale` across and tinted by the fluid's linear `tint`; `support` stands on
   * the ground under it.
   */
  readonly pipe: {
    readonly glass: readonly FactoryMeshPart[];
    readonly fluid: readonly FactoryMeshPart[];
    readonly fluidScale: number;
    readonly support: readonly FactoryMeshPart[];
    readonly height: number;
    readonly tint: ReadonlyMap<ItemId, FactoryColor>;
  };
  /** Over a crafter, its recipe's product, over a miner what it mines: one cell of the cargo's atlas */
  readonly recipe: FactoryMeshPart;
  /** In the middle of a building, its name: the cell of the part's atlas of each building id */
  readonly names: { readonly part: FactoryMeshPart; readonly cell: ReadonlyMap<string, number> };
}

/** Buildings, belts and pipes to draw: a layout's, or a placement not made yet. */
export interface FactoryScene {
  readonly buildings: Iterable<BuildingPlacement>;
  /** Belt and pipe cells (`PlacedBelt.layer`) */
  readonly belts: Iterable<PlacedBelt>;
  /** A placement that cannot be made there: drawn in the warning tint */
  readonly blocked?: boolean;
}

/**
 * Where the GPU's copy of a factory stands: `upload` sends the CPU's graph and state next frame;
 * `running` ticks on the GPU, the CPU state a read-back mirror of it; `draining` stops ticking
 * while edits wait, until a readback taken with the GPU stopped makes the mirror exact.
 */
export type FactoryGpuPhase = 'upload' | 'running' | 'draining';

/**
 * A running factory: its simulation, ticked on the GPU (FactorySimulationSystem banks the time,
 * FactoryRenderSystem hands the ticks over in the frame's job), and how it is drawn (the
 * entity's InstanceRenderComponent batches). `factory.state` mirrors the GPU's state as last
 * read back; edits reach the GPU through the drain and upload of `gpu`.
 */
export class FactoryComponent extends Component {
  static componentName = 'Factory';

  factory!: FactoryWorld;
  visuals?: FactoryVisuals;
  /** What the player is about to place, drawn over the layout */
  preview?: FactoryScene;
  /** What the player has selected of the layout, drawn over itself */
  selection?: FactoryScene;
  paused = false;
  /** Simulation time not yet stepped, below one tick. */
  pendingMs = 0;
  /** Whole ticks banked and not yet handed to the GPU. */
  owedTicks = 0;
  gpu: FactoryGpuPhase = 'upload';
  /** A readback taken while draining has come back: the mirror is the GPU's state. */
  drained = false;
  /** This frame's GPU work. */
  job?: FactoryJob;

  constructor(props: { factory: FactoryWorld; visuals?: FactoryVisuals }) {
    super(FactoryComponent.componentName);
    this.recreate(props);
  }

  recreate(props: { factory: FactoryWorld; visuals?: FactoryVisuals }): void {
    this.reset();
    this.factory = props.factory;
    this.visuals = props.visuals;
  }

  /** The world's layout and state replaced with a save's: the GPU's copy is sent again. */
  restore(save: FactorySave): void {
    this.factory.restore(save);
    this.gpu = 'upload';
    this.drained = false;
    this.owedTicks = 0;
  }

  // The factory's entity is what keeps its models and textures loaded
  onAttach(entity: IEntity): void {
    super.onAttach(entity);
    for (const asset of this.visuals?.assets ?? []) assetRegistry.acquire(asset);
  }

  onDetach(): void {
    for (const asset of this.visuals?.assets ?? []) assetRegistry.release(asset);
    super.onDetach();
  }

  reset(): void {
    super.reset();
    this.visuals = undefined;
    this.preview = undefined;
    this.selection = undefined;
    this.paused = false;
    this.pendingMs = 0;
    this.owedTicks = 0;
    this.gpu = 'upload';
    this.drained = false;
    this.job = undefined;
  }
}
