/**
 * The roster's names and portraits, cooked from the export's `_global/characters.json` and
 * `_global/ui/ui.json` (the squad UI: CharacterTable names and the horizontal head card sprite,
 * `charhorheadicon/<charId>`) into
 *
 *   _global/roster.json              HGRPRosterData (packages/web-client/src/stages/hgrp/roster.ts)
 *   _global/roster/<charId>.png      the head card's texture, verbatim
 *
 * A character folder is matched to its CharacterTable entry by `chr_<id>_<folder>`; a skin
 * folder (`endminfink`, `minghe02`) has no entry of its own and takes the one entry with its id.
 * The card is the sprite's crop of its texture: the texture ships whole with the crop and the
 * texture's size beside it, and the page draws the crop.
 */
import fs from 'node:fs';
import path from 'node:path';

export const ROSTER_SCHEMA_VERSION = 2;
const PORTRAIT_DIR = 'roster';

function readJson(file) {
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

function entryFor(ui, folder, id) {
  const own = ui[`chr_${id}_${folder}`];
  if (own) return [`chr_${id}_${folder}`, own];
  const sameId = Object.entries(ui).filter(([charId]) => charId.startsWith(`chr_${id}_`));
  return sameId.length === 1 ? sameId[0] : undefined;
}

export function cookRoster({ src, out }) {
  const characters = readJson(path.join(src, '_global', 'characters.json')).characters;
  const uiDir = path.join(src, '_global', 'ui');
  const ui = readJson(path.join(uiDir, 'ui.json')).characters;

  const portraitDir = path.join(out, '_global', PORTRAIT_DIR);
  fs.rmSync(portraitDir, { recursive: true, force: true });
  fs.mkdirSync(portraitDir, { recursive: true });

  const roster = {};
  const unnamed = [];
  const copied = new Set();
  for (const [folder, character] of Object.entries(characters).sort(([a], [b]) =>
    a.localeCompare(b),
  )) {
    const found = entryFor(ui, folder, character.id);
    if (!found) {
      unnamed.push(folder);
      continue;
    }
    const [charId, entry] = found;
    const card = entry.portraits?.horHead;
    let portrait = null;
    if (card?.file && card.sprite) {
      const sprite = readJson(path.join(uiDir, card.sprite));
      const { width, height } = sprite.texture;
      portrait = {
        file: `${PORTRAIT_DIR}/${charId}.png`,
        texture: { width, height },
        crop: card.crop,
      };
      if (!copied.has(charId)) {
        fs.copyFileSync(path.join(uiDir, card.file), path.join(out, '_global', portrait.file));
        copied.add(charId);
      }
    }
    roster[folder] = { charId, name: entry.name, rarity: entry.rarity, portrait };
  }

  fs.writeFileSync(
    path.join(out, '_global', 'roster.json'),
    JSON.stringify({ schemaVersion: ROSTER_SCHEMA_VERSION, characters: roster }, null, 2),
  );
  const withPortrait = Object.values(roster).filter((entry) => entry.portrait).length;
  console.log(
    `\n[roster] ${Object.keys(roster).length} characters named, ${withPortrait} with a portrait` +
      (unnamed.length ? `; no CharacterTable entry: ${unnamed.join(', ')}` : ''),
  );
}
