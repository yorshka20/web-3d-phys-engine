import type { HGRPBattle } from '@hgrp/formats/battle';
import { playedHGRPSkill } from '@hgrp/readers/skillTimeline';
import { type HGRPStageCharacter, hgrpStage } from './characters';
import {
  HGRP_GAMEPLAY_SETTING_NAMES,
  type HGRPGameplaySettingName,
  type HGRPGameplaySettings,
} from '@hgrp/formats/gameplaySettings';

// The world-side data the stage plays characters with: each character's battle.json and the
// gameplay settings they share. Fetched on first use and kept by URL, which is content-hashed
// in a deployment.

const fetched = new Map<string, Promise<unknown>>();

function fetchJson<T>(url: string): Promise<T> {
  let pending = fetched.get(url);
  if (!pending) {
    pending = fetch(url).then(async (response) => {
      if (!response.ok) throw new Error(`[hgrp] ${url}: HTTP ${response.status}`);
      return response.json();
    });
    // A failed fetch is not kept: the next ask tries again
    pending.catch(() => fetched.delete(url));
    fetched.set(url, pending);
  }
  return pending as Promise<T>;
}

const played = new Map<string, Promise<HGRPBattle>>();

/**
 * The character's battle.json, its skills' timelines as they play (@hgrp/readers/skillTimeline.ts); undefined
 * for a character the export gives no world template.
 */
export async function hgrpBattleOf(character: HGRPStageCharacter): Promise<HGRPBattle | undefined> {
  const url = character.source.battleUrl;
  if (!url) return undefined;
  let pending = played.get(url);
  if (!pending) {
    pending = fetchJson<HGRPBattle>(url).then((battle) => {
      if (battle.schemaVersion !== 3) {
        throw new Error(
          `[hgrp] ${character.label}: battle.json schema ${battle.schemaVersion}, expected 3 ` +
            '(re-run scripts/hgrp/convert.mjs --battle-only)',
        );
      }
      const skills = Object.fromEntries(
        Object.entries(battle.skills).map(([id, skill]) => [id, playedHGRPSkill(skill)]),
      );
      return { ...battle, skills };
    });
    pending.catch(() => played.delete(url));
    played.set(url, pending);
  }
  return pending;
}

/** The gameplay settings every character shares (`_global/`). */
export async function hgrpGameplaySettings(): Promise<HGRPGameplaySettings> {
  const entries = await Promise.all(
    HGRP_GAMEPLAY_SETTING_NAMES.map(async (name: HGRPGameplaySettingName) => {
      const url = hgrpStage.gameplaySettingUrls[name];
      if (!url) throw new Error(`[hgrp] the asset set has no _global/${name}.json`);
      return [name, await fetchJson(url)] as const;
    }),
  );
  return Object.fromEntries(entries) as unknown as HGRPGameplaySettings;
}
