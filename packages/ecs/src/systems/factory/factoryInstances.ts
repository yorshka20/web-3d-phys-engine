import {
  type BuildingHandle,
  type BuildingPlacement,
  type Dir,
  opposite,
  type PlacedBelt,
  turn,
} from '@factory/index';
import { MESH_INSTANCE, MESH_INSTANCE_FLOATS } from '@renderer/frame/types';
import type {
  FactoryBeltPiece,
  FactoryMeshPart,
  FactoryScene,
  FactoryVisuals,
} from '../../components/factory/FactoryComponent';

/** A building an instance draws: placed (with its handle), or about to be. */
export type DrawnBuilding = BuildingPlacement & { readonly handle?: BuildingHandle };

/** The instances of one mesh part: a growable array of MESH_INSTANCE records. */
export class PartInstances {
  instances = new Float32Array(MESH_INSTANCE_FLOATS * 64);
  count = 0;
  /** Per instance, the building it draws, if it draws one. */
  readonly owners: (DrawnBuilding | undefined)[] = [];

  constructor(readonly part: FactoryMeshPart) {}

  /**
   * Appends an instance turned about +y so that its +z points along (dirX, dirZ), a unit
   * vector, scaled by `scale` and placed at (x, y, z).
   */
  push(
    x: number,
    y: number,
    z: number,
    dirX: number,
    dirZ: number,
    param = 0,
    scale = 1,
    owner?: DrawnBuilding,
  ): void {
    if ((this.count + 1) * MESH_INSTANCE_FLOATS > this.instances.length) {
      const grown = new Float32Array(this.instances.length * 2);
      grown.set(this.instances);
      this.instances = grown;
    }
    this.owners[this.count] = owner;
    const o = this.count++ * MESH_INSTANCE_FLOATS;
    const out = this.instances;
    const c = dirZ * scale;
    const s = dirX * scale;
    out.set([c, 0, s, x], o + MESH_INSTANCE.row0);
    out.set([0, scale, 0, y], o + MESH_INSTANCE.row1);
    out.set([-s, 0, c, z], o + MESH_INSTANCE.row2);
    out.set([param, 0, 0, 0], o + MESH_INSTANCE.params);
  }

  /** As `push`, the instance stretched `length` times along its own +z. */
  pushStretched(x: number, y: number, z: number, dirX: number, dirZ: number, length: number): void {
    this.push(x, y, z, dirX, dirZ);
    const o = (this.count - 1) * MESH_INSTANCE_FLOATS;
    this.instances[o + MESH_INSTANCE.row0 + 2] *= length;
    this.instances[o + MESH_INSTANCE.row2 + 2] *= length;
  }

  /**
   * Appends a camera-facing icon at (x, y, z) drawn from atlas `cell`, moved `toward` metres
   * toward the camera (IconMaterial).
   */
  pushFacing(x: number, y: number, z: number, cell: number, toward: number): void {
    this.push(x, y, z, 0, 1, cell);
    this.instances[(this.count - 1) * MESH_INSTANCE_FLOATS + MESH_INSTANCE.params + 1] = toward;
  }

  /** Sets each instance's emission colour (params.zw) to that of the building it draws. */
  illuminate(glowOf: (building: DrawnBuilding) => readonly [number, number]): void {
    for (let i = 0; i < this.count; i++) {
      const owner = this.owners[i];
      if (owner)
        this.instances.set(glowOf(owner), i * MESH_INSTANCE_FLOATS + MESH_INSTANCE.params + 2);
    }
  }

  /** Sets each instance's vertex animation frame (params.y) to that of the building it draws. */
  animate(frameOf: (building: DrawnBuilding) => number): void {
    for (let i = 0; i < this.count; i++) {
      const owner = this.owners[i];
      if (owner)
        this.instances[i * MESH_INSTANCE_FLOATS + MESH_INSTANCE.params + 1] = frameOf(owner);
    }
  }
}

// The unit vector of a quarter-turn count: rotation r turns +z by r × 90° toward +x
const TURN_X = [0, 1, 0, -1];
const TURN_Z = [1, 0, -1, 0];

/** Groups instances by mesh part, keyed by the part's draw identity. */
export class PartBatches {
  readonly parts = new Map<string, PartInstances>();

  clear(): void {
    for (const part of this.parts.values()) part.count = 0;
  }

  of(part: FactoryMeshPart): PartInstances {
    const key = `${part.assetId}|${part.geometryId}|${part.material.materialKey}`;
    let instances = this.parts.get(key);
    if (!instances) {
      instances = new PartInstances(part);
      this.parts.set(key, instances);
    }
    return instances;
  }
}

// A support under every third pipe cell along a run, and under every corner
const PIPE_SUPPORT_EVERY = 3;

/** Every building, belt and pipe cell of `scene`: a factory's layout, or a placement preview. */
export function sceneInstances(
  scene: FactoryScene,
  visuals: FactoryVisuals,
  out: PartBatches,
): void {
  out.clear();
  for (const building of scene.buildings) {
    const parts = visuals.buildings.get(building.def.id);
    if (!parts) continue;
    const x = building.x + (building.width - 1) / 2;
    const z = building.z + (building.depth - 1) / 2;
    for (const part of parts) {
      out.of(part).push(x, 0, z, TURN_X[building.rot], TURN_Z[building.rot], 0, 1, building);
    }
  }
  for (const belt of scene.belts) {
    if (belt.layer === 'pipe') {
      pipeInstances(belt, visuals.pipe, out);
      continue;
    }
    const piece = beltPiece(belt, visuals);
    const rot = turn(belt.inDir, piece.turn);
    for (const part of piece.parts) {
      out.of(part).push(belt.x, 0, belt.z, TURN_X[rot], TURN_Z[rot]);
    }
  }
}

// Heading +z, a turn to +x is a left turn (grid.ts)
function beltPiece(belt: PlacedBelt, visuals: FactoryVisuals): FactoryBeltPiece {
  if (belt.outDir === belt.inDir) return visuals.belt.straight;
  return belt.outDir === turn(belt.inDir, 1) ? visuals.belt.left : visuals.belt.right;
}

/**
 * A pipe cell's glass: a straight one is one tube; a corner is two half tubes from the cell's
 * centre to its entry and exit edges (pipeSegments). The tubes face the way the fluid flows, so
 * their arrows run with it.
 */
function pipeInstances(cell: PlacedBelt, pipe: FactoryVisuals['pipe'], out: PartBatches): void {
  const corner = cell.inDir !== cell.outDir;
  for (const part of pipe.glass) {
    const radius = Math.max(part.geometryData.bounds.max[0], 0);
    for (const s of pipeSegments(cell, radius)) {
      out.of(part).pushStretched(s.x, pipe.height, s.z, TURN_X[s.dir], TURN_Z[s.dir], s.length);
    }
  }
  if (corner || (cell.x + cell.z) % PIPE_SUPPORT_EVERY === 0) {
    for (const part of pipe.support) {
      out.of(part).push(cell.x, 0, cell.z, TURN_X[cell.inDir], TURN_Z[cell.inDir]);
    }
  }
}

/**
 * The tubes of a pipe cell, each facing the way the fluid flows through it: a straight cell is
 * one tube a cell long; a corner is a half tube from its entry edge and one to its exit edge,
 * each reaching past the centre by the tube's radius so the outside of the bend is closed. The
 * GPU writes a pipe's fluid with the same segments (renderer shaders/compute/factory/emit.wgsl).
 */
export function pipeSegments(
  cell: PlacedBelt,
  radius: number,
): { x: number; z: number; dir: Dir; length: number }[] {
  if (cell.inDir === cell.outDir) return [{ x: cell.x, z: cell.z, dir: cell.inDir, length: 1 }];
  const length = 0.5 + radius;
  const middle = (0.5 - radius) / 2;
  const back = opposite(cell.inDir);
  return [
    {
      x: cell.x + TURN_X[back] * middle,
      z: cell.z + TURN_Z[back] * middle,
      dir: cell.inDir,
      length,
    },
    {
      x: cell.x + TURN_X[cell.outDir] * middle,
      z: cell.z + TURN_Z[cell.outDir] * middle,
      dir: cell.outDir,
      length,
    },
  ];
}
