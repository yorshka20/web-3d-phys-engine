#!/usr/bin/env node
/**
 * Resident weapon effects: the effect subtrees a weapon prefab carries itself (export
 * `_weapons/index.json` schemaVersion 3, `models[m].effects`) and the ones its max-refinement
 * variant adds (`<model>_refined.json` `addedNodes`), cooked into the effect library like any
 * effect prefab, plus one placement file per weapon model.
 *
 *   node scripts/hgrp/vfx-weapons.mjs --src <export-root> --out <hgrp root>
 *
 * Writes, and touches nothing else:
 *   _vfx/<model>__<node>.vfx.json / .preset.json   one effect per subtree (vfx.mjs EffectCook)
 *   _vfx/meshes/*.glb, _vfx/textures/*.png         what they draw with
 *   _weapons/<model>/effects.json                  WeaponEffectsFile: where each one sits
 *
 * The weapon's converted glb (convert.mjs, `<out>/_weapons/<model>/<model>.glb`) comes from the
 * prefab's FBX, which carries the base subtrees' MeshRenderers: the model draws those, so a base
 * effect keeps only what the FBX has no place for, its particle systems. A refined variant's
 * added subtrees are in no FBX and keep everything. Each placement is the subtree root's frame
 * in the weapon model's space — its parent node's (`parent`, '' = the prefab root) bind-pose
 * world matrix read from that glb, times the root Transform's local position and rotation (the
 * effect cook resets an effect root to identity and keeps its scale) — so the runtime carries it
 * on the socket the weapon itself hangs on, whether or not the weapon model keeps a node graph.
 * The refined variant shows the base subtrees it does not remove (`removedNodes`) and the ones
 * it adds.
 */
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { NodeIO } from '@gltf-transform/core';
import { createModelIO } from './model-io.mjs';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { mat4 } from 'gl-matrix';
import { completePreset } from './material-preset.mjs';
import { createStats, EffectCook, meshDocument } from './vfx.mjs';
import { mirrorPosition, mirrorQuat, num, parseUnityJson, vec3Of } from './vfx-curves.mjs';

// Column-major T·R, the frame SocketComponent.local is read in
function translationRotation([px, py, pz], [x, y, z, w]) {
  const xx = x * x;
  const yy = y * y;
  const zz = z * z;
  const xy = x * y;
  const xz = x * z;
  const yz = y * z;
  const wx = w * x;
  const wy = w * y;
  const wz = w * z;
  return [
    1 - 2 * (yy + zz),
    2 * (xy + wz),
    2 * (xz - wy),
    0,
    2 * (xy - wz),
    1 - 2 * (xx + zz),
    2 * (yz + wx),
    0,
    2 * (xz + wy),
    2 * (yz - wx),
    1 - 2 * (xx + yy),
    0,
    px,
    py,
    pz,
    1,
  ];
}

function effectName(model, nodePath, refined) {
  const leaf = nodePath.slice(nodePath.lastIndexOf('/') + 1);
  return `${model}${refined ? '_refined' : ''}__${leaf}`;
}

// The weapon model's nodes by prefab path (the root's own name left out, as nodePaths does),
// with their bind-pose frames in the model's space. Blender's FBX round trip stores every node
// conjugated into its Z-up frame and puts the way back on the root alone (W(n) = E(n) · W(root),
// E the engine-frame prefab transform), so a node's frame is its glb world matrix with the
// root's undone; mesh renderers come out the same either way, which is why the model draws right.
async function modelFrames(glbPath) {
  const doc = await createModelIO(ALL_EXTENSIONS).read(glbPath);
  const scene = doc.getRoot().getDefaultScene() ?? doc.getRoot().listScenes()[0];
  const [root] = scene.listChildren();
  const unroot = mat4.invert([], root.getWorldMatrix());
  const frames = new Map([['', mat4.identity([])]]);
  const walk = (node, prefix) => {
    for (const child of node.listChildren()) {
      const key = prefix ? `${prefix}/${child.getName()}` : child.getName();
      frames.set(key, mat4.multiply([], child.getWorldMatrix(), unroot));
      walk(child, key);
    }
  };
  walk(root, '');
  return frames;
}

function cookSubtree({ name, file, presetFile, entry, weaponsSrc, stats, frames, meshes }) {
  const prefab = parseUnityJson(fs.readFileSync(path.join(weaponsSrc, file), 'utf8'));
  const exported = JSON.parse(fs.readFileSync(path.join(weaponsSrc, presetFile), 'utf8'));
  const cook = new EffectCook(
    name,
    { objects: prefab.objects, root: entry.root },
    exported.materials,
    stats,
    weaponsSrc,
  );
  const effect = cook.cook();
  if (!meshes) effect.meshRenderers = [];
  const parent = frames.get(entry.parent);
  if (!parent) {
    throw new Error(`${file}: ${entry.node} hangs under ${entry.parent}, not in the weapon model`);
  }
  const transform = prefab.objects[entry.root].data;
  const local = mat4.multiply(
    [],
    parent,
    translationRotation(
      mirrorPosition(vec3Of(transform.m_LocalPosition)),
      mirrorQuat([
        num(transform.m_LocalRotation.X),
        num(transform.m_LocalRotation.Y),
        num(transform.m_LocalRotation.Z),
        num(transform.m_LocalRotation.W),
      ]),
    ),
  );
  return {
    cook,
    effect,
    exported,
    placement: { effect: name, node: entry.node, local: Array.from(local, (v) => +v.toFixed(6)) },
  };
}

export async function cookWeaponEffects({ src, out }) {
  const weaponsSrc = path.join(src, '_weapons');
  const index = JSON.parse(fs.readFileSync(path.join(weaponsSrc, 'index.json'), 'utf8'));
  if (index.schemaVersion < 3)
    throw new Error(`_weapons/index.json schemaVersion ${index.schemaVersion} < 3`);
  const texSrc = path.join(weaponsSrc, index.textures ?? 'textures');
  const vfxOut = path.join(out, '_vfx');
  fs.mkdirSync(path.join(vfxOut, 'meshes'), { recursive: true });
  fs.mkdirSync(path.join(vfxOut, 'textures'), { recursive: true });
  const stats = createStats();
  const meshes = new Map();
  const textures = new Set();
  const written = [];

  const emit = ({ cook, effect, exported, placement }) => {
    fs.writeFileSync(path.join(vfxOut, `${effect.name}.vfx.json`), JSON.stringify(effect));
    const { preset } = completePreset(
      { ...exported, character: effect.name },
      null,
      texSrc,
      cook.materials,
    );
    for (const material of Object.values(preset.materials)) {
      for (const tex of Object.values(material.textures ?? {})) {
        if (fs.existsSync(path.join(texSrc, tex))) textures.add(tex);
        else stats.texturesMissing.add(tex);
      }
    }
    fs.writeFileSync(path.join(vfxOut, effect.preset), JSON.stringify(preset));
    // Mesh renderers and mesh-mode particle renderers both name their mesh file
    const used = new Set(JSON.stringify(effect).match(/meshes\/[^"]+\.glb/g) ?? []);
    for (const [file, source] of cook.meshes) {
      if (used.has(file)) meshes.set(file, source);
    }
    if (effect.unsupported.length)
      console.warn(`[vfx-weapons] ${effect.name}: ${effect.unsupported.join(', ')}`);
    return placement;
  };

  const drawn = ({ effect }) => effect.systems.length > 0 || effect.meshRenderers.length > 0;
  for (const [model, row] of Object.entries(index.models)) {
    if (!row.effects && !row.refined?.file) continue;
    const glb = path.join(out, '_weapons', model, `${model}.glb`);
    if (!fs.existsSync(glb)) {
      console.warn(`[vfx-weapons] ${model}: no converted model at ${glb}`);
      continue;
    }
    const frames = await modelFrames(glb);
    const base = [];
    const added = [];
    let removed = [];
    if (row.effects) {
      const file = JSON.parse(fs.readFileSync(path.join(weaponsSrc, row.effects.file), 'utf8'));
      for (const entry of file.effectNodes) {
        const placed = cookSubtree({
          name: effectName(model, entry.node, false),
          file: row.effects.file,
          presetFile: row.effects.preset,
          entry,
          weaponsSrc,
          stats,
          frames,
          meshes: false,
        });
        if (drawn(placed)) base.push(emit(placed));
      }
    }
    if (row.refined) {
      const edits = JSON.parse(fs.readFileSync(path.join(weaponsSrc, row.refined.file), 'utf8'));
      removed = edits.removedNodes ?? [];
      for (const entry of edits.addedNodes ?? []) {
        const placed = cookSubtree({
          name: effectName(model, entry.node, true),
          file: row.refined.file,
          presetFile: row.refined.preset,
          entry,
          weaponsSrc,
          stats,
          frames,
          meshes: true,
        });
        if (drawn(placed)) added.push(emit(placed));
      }
    }
    if (base.length === 0 && added.length === 0) continue;
    const under = (node, root) => node === root || node.startsWith(`${root}/`);
    const file = {
      schemaVersion: 1,
      model,
      base,
      refined: [...base.filter((p) => !removed.some((r) => under(p.node, r))), ...added],
    };
    const dir = path.join(out, '_weapons', model);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'effects.json'), JSON.stringify(file, null, 2));
    written.push(`${model}: base ${base.length}, refined ${file.refined.length}`);
  }

  const io = new NodeIO();
  for (const [file, source] of [...meshes].sort()) {
    const name = path.basename(file, '.glb');
    const { doc, hasUv } = meshDocument(weaponsSrc, source, name);
    if (!hasUv) console.warn(`[vfx-weapons] mesh ${name} has no UV`);
    fs.writeFileSync(path.join(vfxOut, file), await io.writeBinary(doc));
  }
  for (const tex of [...textures].sort()) {
    fs.copyFileSync(path.join(texSrc, tex), path.join(vfxOut, 'textures', tex));
  }
  console.log(`[vfx-weapons] ${written.length} models\n  ${written.join('\n  ')}`);
  console.log(
    `[vfx-weapons] ${stats.effects} effects, ${meshes.size} meshes, ${textures.size} textures` +
      (stats.materialsMissing.size
        ? `; materials missing: ${[...stats.materialsMissing].join(', ')}`
        : '') +
      (stats.texturesMissing.size
        ? `; textures missing: ${[...stats.texturesMissing].join(', ')}`
        : ''),
  );
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = {};
  for (let i = 2; i < process.argv.length; i++) {
    if (process.argv[i] === '--src') args.src = process.argv[++i];
    else if (process.argv[i] === '--out') args.out = process.argv[++i];
  }
  if (!args.src || !args.out) {
    console.error('Usage: node scripts/hgrp/vfx-weapons.mjs --src <export-root> --out <hgrp root>');
    process.exit(1);
  }
  await cookWeaponEffects(args);
}
