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
 */

import fs from 'node:fs';
import path from 'node:path';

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

const [reference, candidate] = process.argv.slice(2);
if (!reference || !candidate) {
  console.error('Usage: node scripts/hgrp/cook-compare.mjs <reference-dir> <candidate-dir>');
  process.exit(1);
}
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
