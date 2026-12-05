/**
 * GPU-compressed copies of a texture folder's PNGs: `<name>.ktx2` beside `<name>.png`, UASTC
 * blocks with Zstd supercompression and the whole mip chain, which the viewer transcodes to BC7
 * or ASTC at load (renderer assets/ktx2). The PNG stays: it is what the viewer loads when the
 * compressed path is off or the GPU has neither format.
 *
 * Only slots whose content survives block compression are compressed: color maps, and the
 * normal map, which holds two independent channels. Everything sampled as a lookup table or
 * thresholded (ramps, LUTs, matcaps, SDF shadow maps), and the packed data maps whose four
 * channels are unrelated quantities (_MetallicGlossMap, _SplitNormalMap), stays PNG: block
 * compression moves a texel's channels together, and an error there shows as banding or a
 * shadow edge that crawls. A file used in any slot outside the list stays PNG for every use.
 * Measured shares of the texture memory per slot: kb design cpu-offload-assessment §4.1.1.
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

/**
 * Which files of a set of materials are compressed, and as what: file -> srgb. `materialSets`
 * are preset `materials` objects (material name -> { textures: slot -> file }).
 */
export function compressionPlan(materialSets) {
  const roles = new Map();
  for (const materials of materialSets) {
    for (const material of Object.values(materials)) {
      for (const [slot, file] of Object.entries(material.textures ?? {})) {
        const role = roles.get(file) ?? new Set();
        role.add(slot in COMPRESSED_SLOTS ? COMPRESSED_SLOTS[slot] : 'keep');
        roles.set(file, role);
      }
    }
  }
  const plan = new Map();
  for (const [file, role] of roles) {
    if (role.size === 1 && !role.has('keep') && /\.png$/i.test(file)) plan.set(file, [...role][0]);
  }
  return plan;
}

/**
 * Bring `texDir`'s KTX2 copies in line with `plan`: each planned PNG gets the cached encode of
 * its content (encoded first if there is none), copies the plan no longer names are removed.
 * Returns counts for the log.
 */
export async function compressTextures(baker, texDir, plan) {
  let encoded = 0;
  let pngBytes = 0;
  let ktx2Bytes = 0;
  let removed = 0;
  let unaligned = 0;
  const wanted = new Set();
  await Promise.all(
    [...plan].map(async ([file, srgb]) => {
      const src = path.join(texDir, file);
      if (!fs.existsSync(src)) return;
      if (!blockAligned(src)) {
        unaligned++;
        return;
      }
      const out = path.join(texDir, ktx2NameOf(file));
      wanted.add(path.basename(out));
      pngBytes += fs.statSync(src).size;
      const png = fs.readFileSync(src);
      const key = createHash('sha256').update(png).digest('hex');
      const cached = path.join(CACHE, `${key}-${srgb ? 'srgb' : 'linear'}${KTX2_EXTENSION}`);
      if (!fs.existsSync(cached)) {
        fs.mkdirSync(CACHE, { recursive: true });
        // Encoded under a private name and renamed, so an interrupted run leaves no partial entry
        const partial = `${cached}.${process.pid}.partial`;
        await baker.texture({ src, out: partial, srgb });
        fs.renameSync(partial, cached);
        encoded++;
      }
      fs.copyFileSync(cached, out);
      ktx2Bytes += fs.statSync(out).size;
    }),
  );
  if (fs.existsSync(texDir)) {
    for (const name of fs.readdirSync(texDir)) {
      if (name.endsWith(KTX2_EXTENSION) && !wanted.has(name)) {
        fs.rmSync(path.join(texDir, name));
        removed++;
      }
    }
  }
  return { files: wanted.size, encoded, removed, unaligned, pngBytes, ktx2Bytes };
}

export function describeCompression({ files, encoded, removed, unaligned, pngBytes, ktx2Bytes }) {
  const mb = (bytes) => (bytes / 2 ** 20).toFixed(1);
  return (
    `[textures] ${files} compressed to KTX2 (${encoded} encoded, ${removed} stale removed, ` +
    `${unaligned} kept as PNG for a size that is not a multiple of 4); ` +
    `${mb(pngBytes)} MB of PNG -> ${mb(ktx2Bytes)} MB`
  );
}
