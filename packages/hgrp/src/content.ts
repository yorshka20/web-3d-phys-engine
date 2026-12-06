import type { HGRPAssetSet } from './assets/assetSet';
import { type HGRPWeaponSource, readHGRPWeaponLibrary } from './assets/sources';
import { HGRPEffects } from './effects';
import type { HGRPBattle } from './formats/battle';
import { HGRP_GAMEPLAY_SETTING_NAMES, type HGRPGameplaySettings } from './formats/gameplaySettings';
import { playedHGRPSkill } from './readers/skillTimeline';

/**
 * What every character loaded from one asset set shares: the set, its weapon library, its
 * effect library and the world-side data, each file read once.
 */
export interface HGRPContent {
  readonly assets: HGRPAssetSet;
  readonly weapons: readonly HGRPWeaponSource[];
  readonly effects: HGRPEffects;
  /** A battle.json with its skills' timelines as they play; undefined without a path. */
  battle(path: string | undefined): Promise<HGRPBattle | undefined>;
  /** The gameplay settings every character shares (`_global/`). */
  gameplaySettings(): Promise<HGRPGameplaySettings>;
}

export async function openHGRPContent(
  assets: HGRPAssetSet,
  fetchFn: typeof fetch = fetch,
): Promise<HGRPContent> {
  const weapons = await readHGRPWeaponLibrary(assets, fetchFn);
  const battles = new Map<string, Promise<HGRPBattle>>();
  let settings: Promise<HGRPGameplaySettings> | undefined;
  return {
    assets,
    weapons,
    effects: new HGRPEffects(assets),
    battle(path) {
      if (!path) return Promise.resolve(undefined);
      let battle = battles.get(path);
      if (!battle) {
        battle = assets
          .json<HGRPBattle>(path, 3, 'scripts/hgrp/convert.mjs --battle-only')
          .then((file) => ({
            ...file,
            skills: Object.fromEntries(
              Object.entries(file.skills).map(([id, skill]) => [id, playedHGRPSkill(skill)]),
            ),
          }));
        battle.catch(() => battles.delete(path));
        battles.set(path, battle);
      }
      return battle;
    },
    gameplaySettings() {
      settings ??= Promise.all(
        HGRP_GAMEPLAY_SETTING_NAMES.map(async (name) => {
          const url = assets.url(`_global/${name}.json`);
          if (!url) throw new Error(`[hgrp] the asset set has no _global/${name}.json`);
          const response = await fetchFn(url);
          if (!response.ok) throw new Error(`[hgrp] ${url}: HTTP ${response.status}`);
          return [name, await response.json()] as const;
        }),
      ).then((entries) => Object.fromEntries(entries) as unknown as HGRPGameplaySettings);
      settings.catch(() => (settings = undefined));
      return settings;
    },
  };
}
