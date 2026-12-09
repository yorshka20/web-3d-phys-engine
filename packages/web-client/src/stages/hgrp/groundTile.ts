import { fetchBytes } from '@renderer/assets/download';

// A tiling ground material on one square tile of its real-world size, as an in-memory glb:
// Poly Haven publishes its texture sets as maps (its texture glTF is a preview sphere), so the
// tile's geometry is written here and the maps are embedded. The stage instances the tile over
// a grid; its UVs span the tile once, so the maps tile across copies without a repeat sampler.
export interface GroundTileMaps {
  // sRGB base color
  baseColor: string;
  // Tangent-space normals, glTF (OpenGL, +Y up) convention
  normal: string;
  // Greyscale roughness, read from its green channel as glTF's metallicRoughness; the material's
  // metallic factor is 0, so the blue channel is ignored
  roughness: string;
}

const GLB_MAGIC = 0x46546c67;
const CHUNK_JSON = 0x4e4f534a;
const CHUNK_BIN = 0x004e4942;
const FLOAT = 5126;
const UNSIGNED_SHORT = 5123;

export async function groundTileGLB(maps: GroundTileMaps, metres: number): Promise<Uint8Array> {
  const images = await Promise.all(
    [maps.baseColor, maps.normal, maps.roughness].map((url) => fetchBytes(url)),
  );

  // A +Y quad on the xz plane: u runs along +x and v along +z, so the bitangent glTF derives
  // (cross(normal, tangent) * w = -z) points to decreasing v, the image's up
  const h = metres / 2;
  const geometry: [ArrayBufferView, number, string, number][] = [
    [new Float32Array([-h, 0, -h, h, 0, -h, h, 0, h, -h, 0, h]), FLOAT, 'VEC3', 4],
    [new Float32Array([0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0]), FLOAT, 'VEC3', 4],
    [new Float32Array([0, 0, 1, 0, 1, 1, 0, 1]), FLOAT, 'VEC2', 4],
    [new Float32Array([1, 0, 0, 1, 1, 0, 0, 1, 1, 0, 0, 1, 1, 0, 0, 1]), FLOAT, 'VEC4', 4],
    [new Uint16Array([0, 2, 1, 0, 3, 2]), UNSIGNED_SHORT, 'SCALAR', 6],
  ];

  const views: { buffer: number; byteOffset: number; byteLength: number }[] = [];
  const pieces: Uint8Array[] = [];
  let offset = 0;
  for (const bytes of [...geometry.map(([array]) => new Uint8Array(array.buffer)), ...images]) {
    views.push({ buffer: 0, byteOffset: offset, byteLength: bytes.byteLength });
    pieces.push(bytes);
    offset = align4(offset + bytes.byteLength);
  }

  const json = {
    asset: { version: '2.0' },
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [{ mesh: 0 }],
    meshes: [
      {
        primitives: [
          {
            attributes: { POSITION: 0, NORMAL: 1, TEXCOORD_0: 2, TANGENT: 3 },
            indices: 4,
            material: 0,
          },
        ],
      },
    ],
    materials: [
      {
        pbrMetallicRoughness: {
          baseColorTexture: { index: 0 },
          metallicFactor: 0,
          metallicRoughnessTexture: { index: 2 },
        },
        normalTexture: { index: 1 },
      },
    ],
    textures: [0, 1, 2].map((source) => ({ source, sampler: 0 })),
    samplers: [{ magFilter: 9729, minFilter: 9987 }],
    images: [0, 1, 2].map((index) => ({
      bufferView: geometry.length + index,
      mimeType: 'image/jpeg',
    })),
    accessors: geometry.map(([, componentType, type, count], bufferView) => ({
      bufferView,
      componentType,
      type,
      count,
      ...(bufferView === 0 ? { min: [-h, 0, -h], max: [h, 0, h] } : {}),
    })),
    bufferViews: views,
    buffers: [{ byteLength: offset }],
  };

  const jsonBytes = new TextEncoder().encode(JSON.stringify(json));
  const jsonLength = align4(jsonBytes.byteLength);
  const glb = new Uint8Array(12 + 8 + jsonLength + 8 + offset);
  const header = new DataView(glb.buffer);
  header.setUint32(0, GLB_MAGIC, true);
  header.setUint32(4, 2, true);
  header.setUint32(8, glb.byteLength, true);
  header.setUint32(12, jsonLength, true);
  header.setUint32(16, CHUNK_JSON, true);
  glb.set(jsonBytes, 20);
  // The JSON chunk is padded with spaces, the binary chunk with zeros
  glb.fill(0x20, 20 + jsonBytes.byteLength, 20 + jsonLength);
  const bin = 20 + jsonLength;
  header.setUint32(bin, offset, true);
  header.setUint32(bin + 4, CHUNK_BIN, true);
  pieces.forEach((bytes, i) => glb.set(bytes, bin + 8 + views[i].byteOffset));
  return glb;
}

function align4(n: number): number {
  return (n + 3) & ~3;
}
