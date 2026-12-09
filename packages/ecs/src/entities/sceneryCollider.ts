import { vec3 } from 'gl-matrix';
import type { Collider3DShape } from '../components/physics/ColliderComponent';
import type { SceneryPiece } from './scenery';

/**
 * The collision volume of a scenery: one static triangle mesh, in world space, of every opaque
 * piece at each of its places — floors, walls, columns, rocks alike (where a body can stand is
 * the slope's to decide, not a mark on the piece). Cut-out and blended pieces (foliage, chains,
 * glass) are left out: their triangles are not the surface the eye sees. Undefined when no piece
 * is solid. `tolerance` is how far the collision surface may stray from the drawn one.
 */
export function sceneryMeshCollider(
  pieces: readonly SceneryPiece[],
  tolerance?: number,
): Collider3DShape | undefined {
  const solid = pieces.filter(
    (piece) =>
      piece.material.alphaMode === 'opaque' && piece.geometryData.primitiveType === 'triangle-list',
  );
  let vertexCount = 0;
  let indexCount = 0;
  for (const piece of solid) {
    vertexCount += piece.geometryData.vertexCount * piece.matrices.length;
    indexCount += piece.geometryData.indexCount * piece.matrices.length;
  }
  if (indexCount === 0) return undefined;

  const positions = new Float32Array(vertexCount * 3);
  const indices = new Uint32Array(indexCount);
  const p = vec3.create();
  let vertexBase = 0;
  let indexAt = 0;
  for (const { geometryData: geometry, matrices } of solid) {
    // Every vertex format leads with the position
    const stride = geometry.vertices.length / geometry.vertexCount;
    for (const matrix of matrices) {
      for (let v = 0; v < geometry.vertexCount; v++) {
        const o = v * stride;
        vec3.set(p, geometry.vertices[o], geometry.vertices[o + 1], geometry.vertices[o + 2]);
        vec3.transformMat4(p, p, matrix);
        positions.set(p, (vertexBase + v) * 3);
      }
      for (let i = 0; i < geometry.indexCount; i++) {
        indices[indexAt++] = vertexBase + geometry.indices[i];
      }
      vertexBase += geometry.vertexCount;
    }
  }
  return { kind: 'mesh', positions, indices, tolerance };
}
