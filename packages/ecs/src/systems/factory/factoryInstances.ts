import { type PlacedBelt, turn } from '@factory/index';
import { MESH_INSTANCE, MESH_INSTANCE_FLOATS } from '@renderer/frame/types';
import type {
  FactoryBeltPiece,
  FactoryMeshPart,
  FactoryScene,
  FactoryVisuals,
} from '../../components/factory/FactoryComponent';

/** The instances of one mesh part: a growable array of MESH_INSTANCE records. */
export class PartInstances {
  instances = new Float32Array(MESH_INSTANCE_FLOATS * 64);
  count = 0;

  constructor(readonly part: FactoryMeshPart) {}

  /**
   * Appends an instance turned about +y so that its +z points along (dirX, dirZ), a unit
   * vector, scaled by `scale` and placed at (x, y, z).
   */
  push(x: number, y: number, z: number, dirX: number, dirZ: number, param = 0, scale = 1): void {
    if ((this.count + 1) * MESH_INSTANCE_FLOATS > this.instances.length) {
      const grown = new Float32Array(this.instances.length * 2);
      grown.set(this.instances);
      this.instances = grown;
    }
    const o = this.count++ * MESH_INSTANCE_FLOATS;
    const out = this.instances;
    const c = dirZ * scale;
    const s = dirX * scale;
    out.set([c, 0, s, x], o + MESH_INSTANCE.row0);
    out.set([0, scale, 0, y], o + MESH_INSTANCE.row1);
    out.set([-s, 0, c, z], o + MESH_INSTANCE.row2);
    out.set([param, 0, 0, 0], o + MESH_INSTANCE.params);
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

/** Every building and belt cell of `scene`: a factory's layout, or a placement preview. */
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
      out.of(part).push(x, 0, z, TURN_X[building.rot], TURN_Z[building.rot]);
    }
  }
  for (const belt of scene.belts) {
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
