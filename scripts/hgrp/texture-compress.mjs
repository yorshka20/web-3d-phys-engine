/**
 * GPU-compressed textures for a texture folder (a character's, the weapon library's, the effect
 * library's): a compressed PNG is replaced by `<name>.ktx2`,
 * UASTC blocks with Zstd supercompression and the whole mip chain, and the presets that sample
 * it are rewritten to name the KTX2 file. The viewer transcodes it to BC7 or ASTC 4x4 at load
 * (renderer assets/ktx2); every WebGPU adapter supports one of the two, so no PNG is kept for
 * a fallback and none is published.
 *
 * Only slots whose content survives block compression are compressed: color maps, and the
 * normal map, which holds two independent channels. Everything sampled as a lookup table or
 * thresholded (ramps, LUTs, matcaps, SDF shadow maps), and the packed data maps whose four
 * channels are unrelated quantities (_MetallicGlossMap, _SplitNormalMap), stays PNG: block
 * compression moves a texel's channels together, and an error there shows as banding or a
 * shadow edge that crawls. A file used in any slot outside the list stays PNG for every use.
 * Measured shares of the texture memory per slot: kb design cpu-offload-assessment §4.1.1.
 *
 * Compressing is idempotent on an output folder: a texture already replaced by its KTX2 file
 * stays so. Taking compression away from a file (a slot leaves the list) needs the PNG back,
 * which only a full conversion of the folder copies again.
 */

import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// Encoding is the slowest step of a cook (about 1 s per 2048² texture per core), and a full
// run rebuilds every output folder, so encodes are kept by content: <sha256 of the PNG>-<role>
// beside the tool's build. ENCODING names the settings of tools/hgrp-cook/src/basis.cpp; a
// change there changes it, which retires every cached copy.
const ENCODING = 'uastc-ldr4x4-default-zstd-mipwrap-basisu250';
const CACHE = fileURLToPath(
  new URL(`../../tools/hgrp-cook/target/ktx2-cache/${ENCODING}/`, import.meta.url),
);

// slot -> whether it holds color (encoded with sRGB metrics and mip filtering) or data; the
// same roles as the renderer's HGRP texture slot table (material/hgrp/textures.ts `srgb`)
export const COMPRESSED_SLOTS = {
  _BaseMap: true,
  _EmissionMap: true,
  _EmotionMap: true,
  _MainTex: true,
  _BlendTex: true,
  _BumpMap: false,
};

// The packed data maps: four unrelated channels each, so block error can move one quantity
// with another (_MetallicGlossMap's B caps the lit side as min(B, ramp.a), an error there shows
// as a shadow edge). Compressed only on request, to compare against the PNG first.
export const DATA_SLOTS = {
  _MetallicGlossMap: false,
  _SplitNormalMap: false,
};

export const KTX2_EXTENSION = '.ktx2';

// BC7 and ASTC 4x4 textures need a base size that is a whole number of blocks
function blockAligned(png) {
  const header = Buffer.alloc(24);
  const fd = fs.openSync(png, 'r');
  try {
    fs.readSync(fd, header, 0, 24, 0);
  } finally {
    fs.closeSync(fd);
  }
  return header.readUInt32BE(16) % 4 === 0 && header.readUInt32BE(20) % 4 === 0;
}

export function ktx2NameOf(png) {
  return `${png.replace(/\.png$/i, '')}${KTX2_EXTENSION}`;
}

// A preset reference as the PNG it was exported as, whether or not a run already compressed it
function pngNameOf(file) {
  return file.replace(/\.ktx2$/i, '.png');
}

/**
 * Which files of a set of materials are compressed, and as what: PNG name -> srgb.
 * `materialSets` are preset `materials` objects (material name -> { textures: slot -> file });
 * `dataMaps` adds DATA_SLOTS to the compressed slots; `keep` names files something other than
 * a preset loads by name (an effect's dissolve texture), which stay PNG.
 */
export function compressionPlan(materialSets, { dataMaps = false, keep = new Set() } = {}) {
  const slots = dataMaps ? { ...COMPRESSED_SLOTS, ...DATA_SLOTS } : COMPRESSED_SLOTS;
  const roles = new Map();
  for (const materials of materialSets) {
    for (const material of Object.values(materials)) {
      for (const [slot, reference] of Object.entries(material.textures ?? {})) {
        const file = pngNameOf(reference);
        const role = roles.get(file) ?? new Set();
        role.add(slot in slots ? slots[slot] : 'keep');
        roles.set(file, role);
      }
    }
  }
  const plan = new Map();
  for (const [file, role] of roles) {
    if (role.size === 1 && !role.has('keep') && !keep.has(file) && /\.png$/i.test(file)) {
      plan.set(file, [...role][0]);
    }
  }
  return plan;
}

// Cache entries being encoded by this process: files with the same content (the effect library
// holds byte-identical copies under different names) share one encode
const encoding = new Map();

// Whether this call encoded `cached` (false: it was already there, or another call made it)
function encodeOnce(baker, cached, src, srgb) {
  if (fs.existsSync(cached)) return Promise.resolve(false);
  if (encoding.has(cached)) return encoding.get(cached).then(() => false);
  const encode = (async () => {
    fs.mkdirSync(CACHE, { recursive: true });
    // Encoded under a private name and renamed, so an interrupted run leaves no partial entry
    const partial = `${cached}.${process.pid}.partial`;
    await baker.texture({ src, out: partial, srgb });
    fs.renameSync(partial, cached);
    return true;
  })();
  encoding.set(cached, encode);
  return encode.finally(() => encoding.delete(cached));
}

/**
 * Bring `texDir` in line with `plan`: each planned PNG is replaced by the cached encode of its
 * content (encoded first if there is none). Returns the PNG names now served as KTX2, for
 * `useCompressedTextures`, and counts for the log.
 */
export async function compressTextures(baker, texDir, plan) {
  let encoded = 0;
  let pngBytes = 0;
  let ktx2Bytes = 0;
  let unaligned = 0;
  const compressed = new Set();
  await Promise.all(
    [...plan].map(async ([file, srgb]) => {
      const src = path.join(texDir, file);
      const out = path.join(texDir, ktx2NameOf(file));
      if (!fs.existsSync(src)) {
        if (fs.existsSync(out)) {
          compressed.add(file);
          ktx2Bytes += fs.statSync(out).size;
        }
        return;
      }
      if (!blockAligned(src)) {
        unaligned++;
        return;
      }
      const png = fs.readFileSync(src);
      pngBytes += png.length;
      const key = createHash('sha256').update(png).digest('hex');
      const cached = path.join(CACHE, `${key}-${srgb ? 'srgb' : 'linear'}${KTX2_EXTENSION}`);
      if (await encodeOnce(baker, cached, src, srgb)) encoded++;
      fs.copyFileSync(cached, out, fs.constants.COPYFILE_FICLONE);
      fs.rmSync(src);
      compressed.add(file);
      ktx2Bytes += fs.statSync(out).size;
    }),
  );
  if (fs.existsSync(texDir)) {
    for (const name of fs.readdirSync(texDir)) {
      if (!name.endsWith(KTX2_EXTENSION)) continue;
      const png = name.slice(0, -KTX2_EXTENSION.length) + '.png';
      if (compressed.has(png)) continue;
      if (fs.existsSync(path.join(texDir, png))) {
        fs.rmSync(path.join(texDir, name));
      } else {
        throw new Error(
          `${path.join(texDir, name)} is no longer compressed and its PNG is gone: ` +
            'convert the folder fully to copy it again',
        );
      }
    }
  }
  return { compressed, encoded, unaligned, pngBytes, ktx2Bytes };
}

/** Point a preset's material textures at the KTX2 files of the PNGs in `compressed`. */
export function useCompressedTextures(materials, compressed) {
  for (const material of Object.values(materials)) {
    for (const [slot, reference] of Object.entries(material.textures ?? {})) {
      const png = pngNameOf(reference);
      material.textures[slot] = compressed.has(png) ? ktx2NameOf(png) : png;
    }
  }
}

export function describeCompression({ compressed, encoded, unaligned, pngBytes, ktx2Bytes }) {
  const mb = (bytes) => (bytes / 2 ** 20).toFixed(1);
  return (
    `[textures] ${compressed.size} as KTX2 (${encoded} encoded, ${unaligned} kept as PNG for a ` +
    `size that is not a multiple of 4); ${mb(pngBytes)} MB of PNG replaced, ` +
    `${mb(ktx2Bytes)} MB of KTX2`
  );
}
