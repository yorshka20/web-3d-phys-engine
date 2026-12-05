// The roster's names and portraits (scripts/hgrp/roster.mjs): what the game calls each
// character and its horizontal head card, keyed by character folder. A folder the data does not
// name (no CharacterTable entry) keeps its folder name and draws no portrait.
import type { HGRPAssetManifest } from './assetManifest';

export const HGRP_ROSTER_SCHEMA_VERSION = 2;

export interface HGRPRosterEntry {
  charId: string;
  name: { cn: string; en: string };
  rarity: number;
  // The head card: its texture (`file`, under `_global/`) and the sprite's crop of it, in
  // texture pixels from the top left; null where the client ships no head card
  portrait: {
    file: string;
    texture: { width: number; height: number };
    crop: { x: number; y: number; width: number; height: number };
  } | null;
}

/** A head card as the page draws it: the texture's URL and the sprite's crop of it. */
export interface HGRPPortrait {
  url: string;
  texture: { width: number; height: number };
  crop: { x: number; y: number; width: number; height: number };
}

export interface HGRPRosterData {
  schemaVersion: typeof HGRP_ROSTER_SCHEMA_VERSION;
  characters: Record<string, HGRPRosterEntry>;
}

export interface HGRPCharacterIdentity {
  name: { cn: string; en: string };
  rarity: number;
  portrait: HGRPPortrait | undefined;
}

/** Each named folder's identity, with its portrait URL resolved; empty when the set has none. */
export async function loadHGRPRoster(
  manifest: HGRPAssetManifest,
  manifestUrl: string,
): Promise<Map<string, HGRPCharacterIdentity>> {
  const identities = new Map<string, HGRPCharacterIdentity>();
  const file = manifest.files['_global/roster.json'];
  if (!file) return identities;
  const url = (path: string) => new URL(path, manifestUrl).href;
  const data = (await (await fetch(url(file))).json()) as HGRPRosterData;
  if (data.schemaVersion !== HGRP_ROSTER_SCHEMA_VERSION) {
    throw new Error(
      `[hgrp] roster.json schemaVersion ${data.schemaVersion}, expected ${HGRP_ROSTER_SCHEMA_VERSION}`,
    );
  }
  for (const [folder, entry] of Object.entries(data.characters)) {
    const cardFile = entry.portrait && manifest.files[`_global/${entry.portrait.file}`];
    identities.set(folder, {
      name: entry.name,
      rarity: entry.rarity,
      portrait:
        entry.portrait && cardFile
          ? { url: url(cardFile), texture: entry.portrait.texture, crop: entry.portrait.crop }
          : undefined,
    });
  }
  return identities;
}
