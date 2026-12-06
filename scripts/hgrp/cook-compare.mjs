/**
 * Compare two cook outputs (convert.mjs --out trees) file by file:
 *   node scripts/hgrp/cook-compare.mjs <reference-dir> <candidate-dir>
 *
 * A change to the converter that is meant to leave its output alone (a speed-up, a refactor)
 * is checked with this against a run of the previous code on the same export. Every file must
 * be byte-identical, with one exception: Blender's glTF exporter is not deterministic in the
 * tangents it computes — two runs of the same script on the same FBX differ in single TANGENT
 * components by 1e-4, the exporter's rounding step — so inside TANGENT accessors (and their
 * min/max) a glb may differ by up to that much. Exits 1 on any other difference.
 *
 * With --clips-within-tolerance, a clip glb (clips/**.glb) that is not byte-identical is
 * compared by what it plays instead: for a change to the bake that is meant to move a value
 * only by rounding (a different math library, another float evaluation order). Both bakes are
 * within key reduction's tolerance of the same curve, so each sampler of the candidate,
 * evaluated at every key time of either, must lie within twice that tolerance plus the
 * channel's quantization step of the reference; structure, names and extras must match, with
 * numbers in extras (sampler indices, the additive reference pose) equal to 1e-5 relative.
 */

import fs from 'node:fs';
import path from 'node:path';
import { createClipIO, readFloats } from './clip-io.mjs';

const TANGENT_TOLERANCE = 1.5e-4;

function listFiles(root) {
  const files = [];
  const visit = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) visit(full);
      else files.push(path.relative(root, full));
    }
  };
  visit(root);
  return files.sort();
}

function readGlb(buffer) {
  if (buffer.readUInt32LE(0) !== 0x46546c67) throw new Error('not a glb');
  const jsonLength = buffer.readUInt32LE(12);
  const json = JSON.parse(buffer.toString('utf8', 20, 20 + jsonLength));
  const binStart = 20 + jsonLength;
  const bin =
    binStart < buffer.length
      ? buffer.subarray(binStart + 8, binStart + 8 + buffer.readUInt32LE(binStart))
      : Buffer.alloc(0);
  return { json, bin };
}

function tangentAccessors(json) {
  const accessors = new Set();
  for (const mesh of json.meshes ?? [])
    for (const primitive of mesh.primitives)
      if (primitive.attributes.TANGENT !== undefined) accessors.add(primitive.attributes.TANGENT);
  return accessors;
}

// The two glbs' difference, or undefined when they differ only by tangent jitter
function compareGlb(a, b) {
  const [ga, gb] = [readGlb(a), readGlb(b)];
  const tangents = tangentAccessors(ga.json);
  const withinTolerance = (x, y) =>
    x.length === y.length && x.every((v, i) => Math.abs(v - y[i]) <= TANGENT_TOLERANCE);
  const strip = (json) => {
    const copy = structuredClone(json);
    for (const index of tangents) {
      delete copy.accessors[index].min;
      delete copy.accessors[index].max;
    }
    return JSON.stringify(copy);
  };
  if (strip(ga.json) !== strip(gb.json)) return 'JSON chunk differs';
  for (const index of tangents) {
    const [x, y] = [ga.json.accessors[index], gb.json.accessors[index]];
    for (const bound of ['min', 'max']) {
      if (x[bound] && !withinTolerance(x[bound], y[bound])) {
        return `TANGENT accessor ${index} ${bound} differs beyond ${TANGENT_TOLERANCE}`;
      }
    }
  }
  if (ga.bin.length !== gb.bin.length) return 'binary chunk length differs';
  // A differing byte is tolerated only inside a TANGENT component (VEC4 float32, possibly
  // interleaved with other attributes in one buffer view), and then only by the tolerance
  const tangentComponentAt = (offset) => {
    for (const index of tangents) {
      const accessor = ga.json.accessors[index];
      const view = ga.json.bufferViews[accessor.bufferView];
      const stride = view.byteStride ?? 16;
      const relative = offset - (view.byteOffset ?? 0) - (accessor.byteOffset ?? 0);
      const element = Math.floor(relative / stride);
      const within = relative - element * stride;
      if (relative >= 0 && element < accessor.count && within < 16) {
        return offset - (within % 4);
      }
    }
    return undefined;
  };
  for (let offset = 0; offset < ga.bin.length; offset++) {
    if (ga.bin[offset] === gb.bin[offset]) continue;
    const component = tangentComponentAt(offset);
    if (component === undefined) return `binary chunk differs at byte ${offset}`;
    const difference = Math.abs(ga.bin.readFloatLE(component) - gb.bin.readFloatLE(component));
    if (!(difference <= TANGENT_TOLERANCE)) {
      return `TANGENT component at byte ${component} differs by ${difference}`;
    }
    offset = component + 3;
  }
  return undefined;
}

// Twice the bake's largest key reduction tolerance per channel kind (tools/hgrp-cook bake.rs),
// plus the quantization step: the quaternion filter's 16 bits, the exponential filter's
// 12-bit mantissa relative to the largest component of the element
const CLIP_TOLERANCE = {
  rotation: (_value) => 2 * 1e-3 + 1e-4,
  translation: (value) => (2 * 1e-4) / Math.sqrt(3) + 2 ** -10 * value,
  scale: (value) => 2 * 1e-4 + 2 ** -10 * value,
  other: (value) => 2 * 1e-4 + 2 ** -23 * value,
};

// A sampler's value at `t`. A rotation is interpolated along the shorter arc, as a glTF
// LINEAR rotation is played: the quaternion filter stores whichever sign keeps the largest
// component positive, so consecutive keys of one rotation may be stored as q and -q.
function sampleAt(times, values, size, interpolation, t, rotation) {
  let i = 0;
  while (i + 1 < times.length && times[i + 1] <= t) i++;
  const out = values.slice(i * size, i * size + size);
  if (interpolation === 'STEP' || i + 1 >= times.length || t <= times[0]) return out;
  const u = (t - times[i]) / (times[i + 1] - times[i]);
  let next = values.slice((i + 1) * size, (i + 2) * size);
  if (rotation && out.reduce((d, v, c) => d + v * next[c], 0) < 0) next = next.map((v) => -v);
  const mixed = out.map((v, c) => v + (next[c] - v) * u);
  if (!rotation) return mixed;
  const length = Math.hypot(...mixed);
  return mixed.map((v) => v / length);
}

function numbersClose(a, b) {
  if (typeof a === 'number' && typeof b === 'number') {
    return Math.abs(a - b) <= 1e-5 * Math.max(1, Math.abs(a));
  }
  if (Array.isArray(a) || Array.isArray(b)) {
    return (
      Array.isArray(a) &&
      Array.isArray(b) &&
      a.length === b.length &&
      a.every((v, i) => numbersClose(v, b[i]))
    );
  }
  if (a && b && typeof a === 'object' && typeof b === 'object') {
    const keys = Object.keys(a);
    return (
      keys.length === Object.keys(b).length && keys.every((k) => k in b && numbersClose(a[k], b[k]))
    );
  }
  return a === b;
}

// The clip's difference beyond tolerance, or undefined
async function compareClip(io, fileA, fileB, worst) {
  const [docA, docB] = [await io.read(fileA), await io.read(fileB)];
  const nodeNames = (doc) =>
    doc
      .getRoot()
      .listNodes()
      .map((n) => n.getName())
      .join('/');
  if (nodeNames(docA) !== nodeNames(docB)) return 'nodes differ';
  const [animsA, animsB] = [docA.getRoot().listAnimations(), docB.getRoot().listAnimations()];
  if (animsA.length !== animsB.length) return 'animation count differs';
  for (let a = 0; a < animsA.length; a++) {
    const [animA, animB] = [animsA[a], animsB[a]];
    if (animA.getName() !== animB.getName()) return 'animation name differs';
    if (!numbersClose(animA.getExtras(), animB.getExtras())) return 'animation extras differ';
    const [samplersA, samplersB] = [animA.listSamplers(), animB.listSamplers()];
    if (samplersA.length !== samplersB.length) return 'sampler count differs';
    const kind = new Map();
    for (const channel of animA.listChannels()) {
      kind.set(channel.getSampler(), channel.getTargetPath());
    }
    const targets = (anim) =>
      anim
        .listChannels()
        .map((c) => `${c.getTargetNode()?.getName()}.${c.getTargetPath()}`)
        .join();
    if (targets(animA) !== targets(animB)) return 'channels differ';
    for (let s = 0; s < samplersA.length; s++) {
      const [sa, sb] = [samplersA[s], samplersB[s]];
      if (sa.getInterpolation() !== sb.getInterpolation()) return `sampler ${s} interpolation`;
      const size = sa.getOutput().getElementSize();
      if (size !== sb.getOutput().getElementSize()) return `sampler ${s} element size`;
      const [ta, va] = [readFloats(sa.getInput()), readFloats(sa.getOutput())];
      const [tb, vb] = [readFloats(sb.getInput()), readFloats(sb.getOutput())];
      if (ta[0] !== tb[0] || ta.at(-1) !== tb.at(-1)) return `sampler ${s} time range`;
      const path = CLIP_TOLERANCE[kind.get(sa)] ? kind.get(sa) : 'other';
      const times = [...new Set([...ta, ...tb])].sort((x, y) => x - y);
      for (const t of times) {
        const rotation = path === 'rotation';
        const x = sampleAt(ta, va, size, sa.getInterpolation(), t, rotation);
        let y = sampleAt(tb, vb, size, sb.getInterpolation(), t, rotation);
        // q and -q are one rotation
        if (rotation && x.reduce((d, v, c) => d + v * y[c], 0) < 0) y = y.map((v) => -v);
        const magnitude = Math.max(...x.map(Math.abs));
        const error = Math.max(...x.map((v, c) => Math.abs(v - y[c])));
        const allowed = CLIP_TOLERANCE[path](magnitude);
        worst[path] = Math.max(worst[path] ?? 0, error / allowed);
        if (!(error <= allowed)) {
          return `sampler ${s} (${path}) differs by ${error} at t=${t}, allowed ${allowed}`;
        }
      }
    }
  }
  return undefined;
}

const args = process.argv.slice(2).filter((arg) => !arg.startsWith('--'));
const clipsWithinTolerance = process.argv.includes('--clips-within-tolerance');
const [reference, candidate] = args;
if (!reference || !candidate) {
  console.error(
    'Usage: node scripts/hgrp/cook-compare.mjs <reference-dir> <candidate-dir> ' +
      '[--clips-within-tolerance] [--list]',
  );
  process.exit(1);
}
const io = clipsWithinTolerance ? createClipIO() : undefined;
// per channel kind, the largest error seen as a fraction of what is allowed
const worst = {};
let withinTolerance = 0;
const [filesA, filesB] = [listFiles(reference), listFiles(candidate)];
const inB = new Set(filesB);
const inA = new Set(filesA);
const onlyReference = filesA.filter((file) => !inB.has(file));
const onlyCandidate = filesB.filter((file) => !inA.has(file));
const differing = [];
let identical = 0;
let jitter = 0;
for (const file of filesA.filter((f) => inB.has(f))) {
  const [a, b] = [
    fs.readFileSync(path.join(reference, file)),
    fs.readFileSync(path.join(candidate, file)),
  ];
  if (a.equals(b)) {
    identical++;
    continue;
  }
  let difference = 'bytes differ';
  const isClip = file.endsWith('.glb') && file.split(path.sep).includes('clips');
  if (clipsWithinTolerance && isClip) {
    try {
      difference = await compareClip(
        io,
        path.join(reference, file),
        path.join(candidate, file),
        worst,
      );
    } catch (error) {
      difference = `unreadable clip: ${error instanceof Error ? error.message : error}`;
    }
    if (difference) differing.push(`${file}: ${difference}`);
    else withinTolerance++;
    continue;
  }
  if (file.endsWith('.glb')) {
    try {
      difference = compareGlb(a, b);
    } catch (error) {
      difference = `unreadable glb: ${error instanceof Error ? error.message : error}`;
    }
  }
  if (difference) differing.push(`${file}: ${difference}`);
  else jitter++;
}
console.log(
  `${identical} files identical, ${jitter} glbs differ only by Blender's tangent jitter; ` +
    `${differing.length} differ, ${onlyReference.length} only in the reference, ` +
    `${onlyCandidate.length} only in the candidate`,
);
if (clipsWithinTolerance) {
  const shares = Object.entries(worst)
    .map(([kind, share]) => `${kind} ${(100 * share).toFixed(1)}%`)
    .join(', ');
  console.log(
    `${withinTolerance} clips within tolerance; largest error as a share of the allowance: ${shares}`,
  );
}
// Every changed file is listed: those are what a review has to explain. Added and removed
// files are listed in full only with --list, since a new export adds them by the thousand.
const listAll = process.argv.includes('--list');
const show = (title, lines, full) => {
  if (lines.length === 0) return;
  console.log(`${title}:`);
  const shown = full || listAll ? lines : lines.slice(0, 20);
  for (const line of shown) console.log(`  ${line}`);
  if (shown.length < lines.length)
    console.log(`  ... ${lines.length - shown.length} more (--list)`);
};
show('differ', differing, true);
show('only in the reference', onlyReference);
show('only in the candidate', onlyCandidate);
process.exit(differing.length + onlyReference.length + onlyCandidate.length > 0 ? 1 : 0);
