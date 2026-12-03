/**
 * The clip glbs' container. A clip's keys are the bulk of the published asset set, and float32
 * keyframes barely compress under the gzip the deploy applies, so clips are written with
 * EXT_meshopt_compression: rotations through meshopt's quaternion filter (16 bits), translations
 * and scales through its exponential filter, then meshopt's byte codec — the encoding gltfpack
 * uses for animation. The engine decodes it once at load (AssetLoader). Samplers no channel
 * targets (the humanoid muscles, Animator parameters, face curves) are coded losslessly.
 *
 * Every script that reads a clip reads it through `createClipIO`.
 */

import { MathUtils, NodeIO } from '@gltf-transform/core';
import { EXTMeshoptCompression } from '@gltf-transform/extensions';
import { MeshoptDecoder, MeshoptEncoder } from 'meshoptimizer';

await MeshoptEncoder.ready;
await MeshoptDecoder.ready;

export function createClipIO() {
  return new NodeIO().registerExtensions([EXTMeshoptCompression]).registerDependencies({
    'meshopt.decoder': MeshoptDecoder,
    'meshopt.encoder': MeshoptEncoder,
  });
}

/** An accessor's values as floats: a decoded rotation is a normalized int16 array. */
export function readFloats(accessor) {
  const array = accessor.getArray();
  if (!accessor.getNormalized()) return Float32Array.from(array);
  const type = accessor.getComponentType();
  return Float32Array.from(array, (value) => MathUtils.decodeNormalizedInt(value, type));
}

export async function writeClip(io, doc, outPath) {
  doc
    .createExtension(EXTMeshoptCompression)
    .setRequired(true)
    .setEncoderOptions({ method: EXTMeshoptCompression.EncoderMethod.FILTER });
  await io.write(outPath, doc);
}
