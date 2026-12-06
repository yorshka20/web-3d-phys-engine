import { hgrpCharacterModel } from '@hgrp/prefabs/character';
import { type HGRPSkillVfx, loadHGRPSkillVfx, preloadHGRPSkillVfx } from '@hgrp/prefabs/skills';
import { type HGRPStageCharacter, hgrpContent } from './characters';

// A character's skill effects load and compile once, the first time the preview or control mode
// asks for them; both play from the same set
const loads = new Map<string, Promise<HGRPSkillVfx | undefined>>();

/**
 * `character`'s skill effects, loaded and compiled (so the first cast of each does not stall).
 * `progress` and `compiling` hear the load that does the work, not a later call that shares it.
 */
export function hgrpSkillsOf(
  character: HGRPStageCharacter,
  hooks: {
    progress?: { add(count: number): void; done(): void };
    compiling?: () => void;
  } = {},
): Promise<HGRPSkillVfx | undefined> {
  const { assetId } = character;
  let load = loads.get(assetId);
  if (!load) {
    load = loadHGRPSkillVfx(
      hgrpContent(),
      character,
      hgrpCharacterModel(character),
      hooks.progress,
    ).then(async (skills) => {
      hooks.compiling?.();
      if (skills) await preloadHGRPSkillVfx(skills);
      return skills;
    });
    // A failed load must not stay memoised, or the character never gets its effects
    load.catch(() => loads.delete(assetId));
    loads.set(assetId, load);
  }
  return load;
}
