// _factory/factory.json, as hgrp-cook factory writes it: the factory units, their materials and
// the factory tables, trimmed. Cells and port directions are in the engine frame (directions as
// quarter turns: 0 = +z, 1 = +x, 2 = -z, 3 = -x); time fields are as the tables give them.

export const HGRP_FACTORY_SCHEMA_VERSION = 1;

export type HGRPFactoryCell = [x: number, z: number];

export interface HGRPFactoryPort {
  cell: HGRPFactoryCell;
  dir: 0 | 1 | 2 | 3;
}

export interface HGRPFactoryStack {
  item: string;
  count: number;
}

export interface HGRPFactoryUnit {
  file: string;
  /** One per glb primitive, in order. */
  submeshes: { material: string }[];
  /** Its vertex animation: the primitives of VAT materials carry JOINTS_0 / WEIGHTS_0. */
  vat?: HGRPFactoryVat;
  /** Its state lights: an index into `HGRPFactoryCatalog.lights`. */
  lights?: number;
}

/** The emission one building state lights a unit with: a gamma colour and an HDR intensity. */
export interface HGRPFactoryLight {
  color: [number, number, number];
  intensity: number;
  /** Blinks toward another light, once every `duration` milliseconds. */
  flash?: { color: [number, number, number]; intensity: number; duration: number };
}

/** A unit's lights, keyed by building state name (FacBuildingState: Idle, Normal, Blocked ...). */
export type HGRPFactoryLights = Record<string, HGRPFactoryLight>;

/**
 * A unit's vertex animation texture (RGBA half floats, row = frame, two columns per bone: its
 * rotation quaternion, then its translation with w = 1; q·p + t of a rest position, engine
 * frame) and the state machine over its clips.
 */
export interface HGRPFactoryVat {
  texture: string;
  size: [width: number, height: number];
  frameRate: number;
  initial: string;
  states: Record<string, HGRPFactoryVatState>;
}

export interface HGRPFactoryVatState {
  /** First row of the state's clip. */
  start: number;
  /** Seconds. */
  length: number;
  loop: boolean;
  speed: number;
  /** A crossfade's `duration` (seconds) is not played: the state switches at `exitTime`. */
  next?: { state: string; exitTime: number; duration: number };
}

export interface HGRPFactoryMaterial {
  /** `tube`: a pipe's glass; `fluid`: what flows inside it */
  kind: 'lit' | 'belt' | 'cargo' | 'tube' | 'fluid' | 'other';
  textures: Partial<
    // orm: occlusion, roughness, metallic in R, G, B (the glTF packing); nro: the cargo's map;
    // arrows: a tube's chevrons, pointing toward the texture's top
    Record<
      'baseColor' | 'normal' | 'orm' | 'nro' | 'emissive' | 'blend' | 'blend2' | 'arrows',
      string
    >
  >;
  floats: Record<string, number>;
  colors: Record<string, [number, number, number, number]>;
}

/** `HGRPFactoryBuilding.type`: the game's FacBuildingType values the readers branch on. */
export const HGRP_FACTORY_BUILDING_TYPE = {
  hub: 1,
  loader: 10,
  unloader: 11,
  subHub: 22,
} as const;

export interface HGRPFactoryBuilding {
  name: string;
  type: number;
  category: string;
  footprint: [width: number, depth: number];
  inputs: HGRPFactoryPort[];
  outputs: HGRPFactoryPort[];
  pipeInputs: HGRPFactoryPort[];
  pipeOutputs: HGRPFactoryPort[];
  power: number;
  needPower: boolean;
  unit: string;
  /** The pedestal under the unit: with item ports, or plain. Absent for units that stand on the ground. */
  base?: { logistic: string; plain: string };
  icon?: string;
}

export interface HGRPFactoryRecipe {
  machine: string;
  group: string;
  inputs: HGRPFactoryStack[];
  outputs: HGRPFactoryStack[];
  totalProgress: number;
  progressRound: number;
  sort: number;
}

/** Item phase: the bit the item's ports and containers carry (solid items ride belts). */
export const HGRP_ITEM_PHASE = { solid: 1, liquid: 2, gas: 4 } as const;

export interface HGRPFactoryItem {
  name: string;
  stackLimit: number;
  phase: number;
  /** The game's inventory group (ItemTable showingType) */
  showing?: number;
  /** The game's order within the group: by the first number, then the second */
  sort?: [number, number];
  iconCell?: number;
  /** A fluid's colour in a pipe, sRGB 0..1: its icon's, as the client's palette is not data */
  color?: [number, number, number];
}

export interface HGRPFactoryCatalog {
  schemaVersion: typeof HGRP_FACTORY_SCHEMA_VERSION;
  iconAtlas: { file: string; cell: number; columns: number };
  units: Record<string, HGRPFactoryUnit>;
  lights: HGRPFactoryLights[];
  materials: Record<string, HGRPFactoryMaterial>;
  buildings: Record<string, HGRPFactoryBuilding>;
  crafters: Record<string, { modes: { mode: string; group: string }[] }>;
  recipes: Record<string, HGRPFactoryRecipe>;
  /** Item miners and gas miners. */
  miners: Record<
    string,
    {
      msPerRound: number;
      mineCell: HGRPFactoryCell;
      yields: (HGRPFactoryStack & { consume?: HGRPFactoryStack })[];
    }
  >;
  /** Liquid pumps: the liquids each can draw. */
  pumps: Record<string, { msPerRound: number; liquids: string[] }>;
  power: {
    /** Poles: the cells (x, z) the footprint's cover grows by, if any, and the wire reach. */
    poles: Record<string, { cover: [x: number, z: number] | null; reach: number }>;
    /** Fuel-burning stations: a fuel burns for its `rounds` of the station's `msPerRound`. */
    stations: Record<string, { msPerRound: number; power: number }>;
    fuels: Record<string, { power: number; rounds: number; energy: number }>;
    hubs: Record<string, { generate: number }>;
  };
  /** Storages: `capacity` stacks, sent into the depot every `msTransfer`. */
  storages: Record<string, { capacity: number; msTransfer: number }>;
  /** Fluid containers: one fluid, `capacity` units. */
  tanks: Record<string, { capacity: number }>;
  belt: {
    msPerRound: number;
    pieces: { straight: string; left: string; right: string; inside: string };
  };
  /**
   * Pipes: `volume` units per cell, crossing a cell in `msPerRound`, at the pipe ports' `height`.
   * `straight` is one cell of tube along z centred on its origin, `support` stands from the
   * ground under it.
   */
  pipe: {
    msPerRound: number;
    volume: number;
    height: number;
    pieces: { straight: string; support: string };
  };
  cargo: string;
  items: Record<string, HGRPFactoryItem>;
}
