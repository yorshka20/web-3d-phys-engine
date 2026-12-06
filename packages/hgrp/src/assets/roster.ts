// The roster's names and portraits (hgrp-cook roster): what the data calls each character
// and its horizontal head card, keyed by character folder. A folder the data does not name (no
// CharacterTable entry) keeps its folder name and draws no portrait.
import type { ByteSource } from '@renderer/assets/download';
import type { HGRPAssetSet } from './assetSet';

export const HGRP_ROSTER_SCHEMA_VERSION = 2;
const HGRP_ROSTER_PATH = '_global/roster.json';

export interface HGRPRosterEntry {
  charId: string;
  name: { cn: string; en: string };
  rarity: number;
  // The head card: its texture (`file`, under `_global/`) and the sprite's crop of it, in texture
  // pixels from the top left; null where the asset set has no head card
  portrait: {
    file: string;
    texture: { width: number; height: number };
    crop: { x: number; y: number; width: number; height: number };
  } | null;
}

/** A head card as the page draws it: the texture and the sprite's crop of it. */
export interface HGRPPortrait {
  image: ByteSource;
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

/** Each named folder's identity, with its portrait resolved; empty when the set has none. */
export async function loadHGRPRoster(
  assets: HGRPAssetSet,
): Promise<Map<string, HGRPCharacterIdentity>> {
  const identities = new Map<string, HGRPCharacterIdentity>();
  if (!assets.file(HGRP_ROSTER_PATH)) return identities;
  const data = await assets.json<HGRPRosterData>(
    HGRP_ROSTER_PATH,
    HGRP_ROSTER_SCHEMA_VERSION,
    'hgrp-cook roster',
  );
  for (const [folder, entry] of Object.entries(data.characters)) {
    const card = entry.portrait && assets.file(`_global/${entry.portrait.file}`);
    identities.set(folder, {
      name: entry.name,
      rarity: entry.rarity,
      portrait:
        entry.portrait && card
          ? { image: card, texture: entry.portrait.texture, crop: entry.portrait.crop }
          : undefined,
    });
  }
  return identities;
}
