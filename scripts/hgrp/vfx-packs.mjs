/**
 * Packs the cooked effect library for publishing: every effect (`_vfx/<name>.vfx.json`) and its
 * preset go into one pack per set of owners, `_vfx/packs/<owners>.json`, and
 * `_vfx/packs/index.json` names each effect's pack. The page reads effects from the packs only
 * (web-client stages/hgrp/vfxLibrary.ts); the per-effect files stay on disk as the cook's
 * output and are not published.
 *
 * Why packs: one file per effect and per preset is more files than a static host takes in one
 * deployment (Cloudflare Pages: 20000), and an effect is never wanted alone — a character's
 * clips and skills bring dozens.
 *
 * An effect's owners are the top-level asset folders (a character, `_weapons`, `_global`) with
 * a JSON file holding a string equal to its name: a trigger table, a battle timeline, a weapon's
 * effects, wherever its schema keeps the name. The pack of a set of owners is loaded with any of
 * them, so a character's own effects come in one file; effects several characters share sit in
 * the pack of exactly that set. An effect nothing names (hit effects no data plays yet) is only
 * ever loaded alone, by name, so it gets a pack of its own, `_unowned.<name>.json`; together
 * they are larger than a static host takes as one file (Pages: 25 MiB). A misplaced effect
 * still loads (the index is complete); it only costs a larger download.
 *
 *   pack   { schemaVersion, effects: { <name>: VfxEffect }, presets: { <file>: preset } }
 *   index  { schemaVersion, packs: { <effect name>: <pack name> } }
 */

import fs from 'node:fs';
import path from 'node:path';

export const VFX_PACK_SCHEMA_VERSION = 1;
const PACK_DIR = 'packs';
const UNOWNED = '_unowned';

function* strings(value) {
  if (typeof value === 'string') yield value;
  else if (Array.isArray(value)) for (const item of value) yield* strings(item);
  else if (value && typeof value === 'object')
    for (const item of Object.values(value)) yield* strings(item);
}

// Every JSON file under `dir`, recursively
function* jsonFiles(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const file = path.join(dir, entry.name);
    if (entry.isDirectory()) yield* jsonFiles(file);
    else if (entry.name.endsWith('.json')) yield file;
  }
}

/** Writes `<out>/_vfx/packs/` from the effects in `<out>/_vfx/` and the folders naming them. */
export function packVfxLibrary(out) {
  const vfxDir = path.join(out, '_vfx');
  if (!fs.existsSync(vfxDir)) return;
  const names = fs
    .readdirSync(vfxDir)
    .filter((file) => file.endsWith('.vfx.json'))
    .map((file) => file.slice(0, -'.vfx.json'.length))
    .sort();
  const library = new Set(names);

  const owners = new Map(names.map((name) => [name, new Set()]));
  for (const entry of fs.readdirSync(out, { withFileTypes: true })) {
    if (!entry.isDirectory() || entry.name === '_vfx') continue;
    for (const file of jsonFiles(path.join(out, entry.name))) {
      for (const value of strings(JSON.parse(fs.readFileSync(file, 'utf8')))) {
        if (library.has(value)) owners.get(value).add(entry.name);
      }
    }
  }

  const packs = new Map();
  const index = {};
  for (const name of names) {
    const pack = [...owners.get(name)].sort().join('+') || `${UNOWNED}.${name}`;
    index[name] = pack;
    let contents = packs.get(pack);
    if (!contents) {
      contents = { schemaVersion: VFX_PACK_SCHEMA_VERSION, effects: {}, presets: {} };
      packs.set(pack, contents);
    }
    const effect = JSON.parse(fs.readFileSync(path.join(vfxDir, `${name}.vfx.json`), 'utf8'));
    contents.effects[name] = effect;
    contents.presets[effect.preset] ??= JSON.parse(
      fs.readFileSync(path.join(vfxDir, effect.preset), 'utf8'),
    );
  }

  const packDir = path.join(vfxDir, PACK_DIR);
  fs.rmSync(packDir, { recursive: true, force: true });
  fs.mkdirSync(packDir, { recursive: true });
  for (const [pack, contents] of packs) {
    fs.writeFileSync(path.join(packDir, `${pack}.json`), JSON.stringify(contents));
  }
  fs.writeFileSync(
    path.join(packDir, 'index.json'),
    JSON.stringify({ schemaVersion: VFX_PACK_SCHEMA_VERSION, packs: index }),
  );
  const unowned = names.filter((name) => !owners.get(name).size).length;
  console.log(
    `\n[vfx-packs] ${names.length} effects in ${packs.size} packs (${unowned} named by no folder)`,
  );
}
