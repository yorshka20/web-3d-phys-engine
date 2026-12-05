import type { AttackComboSegment } from '@ecs/components/combat/AttackComboComponent';
import type { ActionPart } from '@animation/locomotion/graph';
import type { HGRPBattle, HGRPMontageClip, HGRPSkill, HGRPSkillAction } from './battleData';

// A character's normal attack and skill as its skill data gives them (battle.json; decompiled
// AbilitySystem: SkillComponent, ComboCacheAction, AllowNextSkillAction, PlayAnimation;
// workbook 2026-12-05-movement-real-data).

// BattleCommandType.Attack: the command a ComboCacheAction remaps to the next segment
const ATTACK_COMMAND = 0;

type TimelineAction<K extends HGRPSkillAction['kind']> = Extract<HGRPSkillAction, { kind: K }>;

export interface HGRPCombat {
  // The attack segments: normalAttackList, then the skills the attack command reaches from
  // them that the list leaves out (a branch). Each plays its animation actions in turn.
  combo: ActionPart[][];
  // Each segment's chain windows, exclusive time and allow windows, seconds of its timeline
  timing: Omit<AttackComboSegment, 'states'>[];
  // The normal skill (E)
  skill?: ActionPart[];
}

/**
 * The combat moves of a character with `battle`'s skill data; `clipName` names a montage's
 * clip in the character's clip pool.
 */
export function hgrpCombat(
  battle: HGRPBattle,
  clipName: (clip: HGRPMontageClip) => string,
): HGRPCombat {
  const skillOf = (id: string): HGRPSkill => {
    const skill = battle.skills[id];
    if (!skill) throw new Error(`[hgrp] battle.json has no skill ${id}`);
    return skill;
  };
  const actionsOf = <K extends HGRPSkillAction['kind']>(skill: HGRPSkill, kind: K) =>
    skill.actions.filter((action): action is TimelineAction<K> => action.kind === kind);

  const list = battle.bundle.normalAttackList;
  if (!Array.isArray(list) || list.length === 0) {
    throw new Error('[hgrp] battle.json has no normalAttackList');
  }
  const segments = list.map(String);
  for (let i = 0; i < segments.length; i++) {
    for (const cache of actionsOf(skillOf(segments[i]), 'comboCache')) {
      for (const mapping of cache.mappings) {
        if (mapping.cmdType === ATTACK_COMMAND && !segments.includes(mapping.skillId)) {
          segments.push(mapping.skillId);
        }
      }
    }
  }

  const partsOf = (id: string): ActionPart[] => {
    const skill = skillOf(id);
    // An action that starts once the skill is over never plays
    const animations = actionsOf(skill, 'animation')
      .filter((action) => action.start < skill.durationFrame)
      .sort((a, b) => a.start - b.start);
    if (animations.length === 0) throw new Error(`[hgrp] skill ${id} plays no animation`);
    return animations.map((action, k) => {
      const montage = battle.montages[action.montage];
      if (!montage) throw new Error(`[hgrp] skill ${id}: no montage ${action.montage}`);
      const clip = montage.clips.main;
      if (montage.kind !== 'clip' || !clip) {
        throw new Error(`[hgrp] skill ${id}: montage ${action.montage} is not a single clip`);
      }
      // The next action takes over where it starts; the last plays to its end or the skill's
      const next = animations[k + 1];
      const until = next ? next.start : Math.min(action.end, skill.durationFrame);
      const played = ((until - action.start) / skill.frameRate) * action.playbackSpeed;
      return {
        clip: clipName(clip),
        from: action.startTime / clip.length,
        to: (action.startTime + played) / clip.length,
        speed: action.playbackSpeed,
        ...(k > 0 ? { blend: action.blendDuration } : {}),
      };
    });
  };

  const timingOf = (id: string): Omit<AttackComboSegment, 'states'> => {
    const skill = skillOf(id);
    const seconds = (frame: number) => frame / skill.frameRate;
    const window = (action: HGRPSkillAction) => ({
      start: seconds(action.start),
      end: seconds(action.end),
    });
    const segment = (skillId: string) => segments.indexOf(skillId);
    return {
      chains: actionsOf(skill, 'comboCache').flatMap((cache) =>
        cache.mappings
          .filter((mapping) => mapping.cmdType === ATTACK_COMMAND)
          .map((mapping) => ({ ...window(cache), next: segment(mapping.skillId) })),
      ),
      exclusive: seconds(skill.exclusiveFrame),
      allows: actionsOf(skill, 'allowNext').flatMap((allow) => {
        const next = allow.skills.map(segment).filter((index) => index >= 0);
        return next.length > 0 ? [{ ...window(allow), next }] : [];
      }),
    };
  };

  const skillId = battle.bundle.normalSkillId;
  return {
    combo: segments.map(partsOf),
    timing: segments.map(timingOf),
    ...(typeof skillId === 'string' && skillId ? { skill: partsOf(skillId) } : {}),
  };
}
