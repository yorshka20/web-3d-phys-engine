/**
 * The model glbs' container (a character's `<folder>.glb`, a library weapon's): written with
 * KHR_mesh_quantization and EXT_meshopt_compression — normals, tangents, texture coordinates,
 * colors and skin weights as normalized integers, then meshopt's vertex and index codecs. The
 * engine decodes it once at load (AssetLoader) and expands every attribute to floats, so the
 * encoding saves download size only.
 *
 * POSITION is not quantized: quantizing it moves each mesh into a normalized volume whose
 * transform the format puts on the mesh's node, or for a skinned mesh into the inverse bind
 * matrices. Vertex positions would then no longer be in the model's space, which every reader of
 * a model's geometry assumes (stage placement, shadow fitting, joint reach), and a rigid mesh's
 * node would carry the volume's scale, which the HGRP shaders read as the stage scale
 * (hgrp_transform.wgsl). Measured on two characters, keeping positions as floats costs about 8%
 * of the quantized size after gzip.
 *
 * The rounding is gltf-transform's meshopt() default ('medium'): normals and tangents to 10
 * bits, texture coordinates to 12, colors (the outline's smooth normal) and weights to 8; a
 * texture coordinate set outside [0, 1] stays float. The one lossy step the cook takes on
 * geometry, accepted after a side-by-side comparison showed no visible difference (kb workbook
 * 2026-12-06-mesh-quantization).
 *
 * Every script that reads or writes a model reads it through `createModelIO`.
 */

import { NodeIO } from '@gltf-transform/core';
import { EXTMeshoptCompression, KHRMeshQuantization } from '@gltf-transform/extensions';
import { quantize, reorder } from '@gltf-transform/functions';
import { MeshoptDecoder, MeshoptEncoder } from 'meshoptimizer';

await MeshoptEncoder.ready;
await MeshoptDecoder.ready;

// `extensions`: what else the reader keeps (a prefab's own extensions); the two the encoding
// needs are always registered
export function createModelIO(extensions = []) {
  return new NodeIO()
    .registerExtensions([...extensions, EXTMeshoptCompression, KHRMeshQuantization])
    .registerDependencies({
      'meshopt.decoder': MeshoptDecoder,
      'meshopt.encoder': MeshoptEncoder,
    });
}

/**
 * Rewrite the model at `glbPath` in its published encoding. Idempotent: an attribute already
 * quantized is left as it is, so a step that adds float attributes to a published model (the
 * preset's fur layers) is followed by this again.
 */
export async function compressModel(glbPath) {
  const io = createModelIO();
  const doc = await io.read(glbPath);
  await doc.transform(
    reorder({ encoder: MeshoptEncoder, target: 'size' }),
    quantize({ pattern: /^(?!POSITION$)/, patternTargets: /^(?!POSITION$)/ }),
  );
  doc
    .createExtension(EXTMeshoptCompression)
    .setRequired(true)
    .setEncoderOptions({ method: EXTMeshoptCompression.EncoderMethod.QUANTIZE });
  await io.write(glbPath, doc);
}
