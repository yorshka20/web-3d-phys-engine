import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { FacialRegion, FacialRig } from '@animation/facial/facial';
import type { HGRPEmotionLibrary } from '../formats/emotions';
import { hgrpMmdFaceTable } from '../readers/mmdFace';

// Machine-local data (gitignored): the converted asset set
const HGRP = resolve(import.meta.dirname, '../../../web-client/assets/hgrp');
const LIBRARY = resolve(HGRP, '_global/emotions.json');
const present = existsSync(LIBRARY);

// The ctrls of a converted character's face rig: all the table reads
function rigOf(folder: string): FacialRig | undefined {
  const file = resolve(HGRP, folder, 'facial.json');
  if (!existsSync(file)) return undefined;
  const ctrls = JSON.parse(readFileSync(file, 'utf8')).ctrls as Record<
    string,
    { region: FacialRegion }
  >;
  const names = Object.keys(ctrls);
  return {
    ctrlNames: names,
    ctrlIndex: new Map(names.map((name, i) => [name, i])),
    ctrlRegion: names.map((name) => ctrls[name].region),
  } as unknown as FacialRig;
}

describe.skipIf(!present)('MMD expressions on the converted face rigs', () => {
  it('drive ctrls the rigs have, in every phoneme family', () => {
    const library = JSON.parse(readFileSync(LIBRARY, 'utf8')) as HGRPEmotionLibrary;
    const rigs = readdirSync(HGRP)
      .filter((folder) => !folder.startsWith('_'))
      .flatMap((folder) => rigOf(folder) ?? []);
    expect(rigs.length).toBeGreaterThan(0);
    // Rigs short of a ctrl a drive names: a few rigs lack some (brow_offset_u_L, relax)
    const missing = new Map<string, Set<FacialRig>>();
    // Rigs on which an expression moves nothing: an emotion's ctrls a few rigs lack (relaxa)
    const idle = new Map<string, Set<FacialRig>>();
    for (const rig of rigs) {
      for (const resting of ['idlea', 'happym', 'sadm', 'surprisedla', 'angrym']) {
        for (const part of ['face', 'lip'] as const) {
          for (const [name, drives] of hgrpMmdFaceTable(library, rig, resting, part)) {
            const moved = drives.filter(({ ctrl }) => rig.ctrlIndex.has(ctrl));
            if (moved.length === 0) idle.set(name, (idle.get(name) ?? new Set()).add(rig));
            for (const { ctrl } of drives) {
              if (!rig.ctrlIndex.has(ctrl))
                missing.set(ctrl, (missing.get(ctrl) ?? new Set()).add(rig));
            }
          }
        }
      }
    }
    for (const [ctrl, short] of missing) expect(short.size / rigs.length, ctrl).toBeLessThan(0.1);
    for (const [name, short] of idle) expect(short.size / rigs.length, name).toBeLessThan(0.1);
  });
});
