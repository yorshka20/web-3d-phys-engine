import type { GeometryData } from '../geometry/GeometryFactory';
import { createGltfVertexBufferLayout } from '../webGPU/core/pipeline/vertexLayouts';

/** A box in mesh space. */
export interface Box {
  min: Float32Array;
  max: Float32Array;
}

const LAYOUT = createGltfVertexBufferLayout();
const STRIDE = Number(LAYOUT.arrayStride) / 4;
const offsetOf = (location: number) =>
  Array.from(LAYOUT.attributes).find((a) => a.shaderLocation === location)!.offset / 4;
const POSITION = offsetOf(0);
const JOINTS = offsetOf(5);
const WEIGHTS = offsetOf(6);

const cache = new WeakMap<GeometryData, Map<number, Box>>();

/**
 * The bind-pose box of the vertices each joint moves (a nonzero weight), by joint index into
 * the skin. A skinned mesh's posed bounds are the union of these boxes, each carried by its
 * joint's palette matrix: every vertex is a weighted blend of its joints' transforms of it,
 * and so lies within the hull of those transformed points.
 */
export function jointBoxes(geometry: GeometryData): ReadonlyMap<number, Box> {
  let boxes = cache.get(geometry);
  if (boxes) return boxes;
  boxes = new Map();
  if (geometry.vertexFormat === 'gltf') {
    const floats = geometry.vertices;
    const ints = new Uint32Array(floats.buffer, floats.byteOffset, floats.length);
    for (let v = 0; v < geometry.vertexCount; v++) {
      const base = v * STRIDE;
      for (let k = 0; k < 4; k++) {
        if (floats[base + WEIGHTS + k] <= 0) continue;
        const joint = ints[base + JOINTS + k];
        let box = boxes.get(joint);
        if (!box) {
          box = {
            min: Float32Array.of(Infinity, Infinity, Infinity),
            max: Float32Array.of(-Infinity, -Infinity, -Infinity),
          };
          boxes.set(joint, box);
        }
        for (let c = 0; c < 3; c++) {
          const p = floats[base + POSITION + c];
          if (p < box.min[c]) box.min[c] = p;
          if (p > box.max[c]) box.max[c] = p;
        }
      }
    }
  }
  cache.set(geometry, boxes);
  return boxes;
}
