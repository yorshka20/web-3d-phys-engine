import type { AttackComboSegment } from '@ecs/components/combat/AttackComboComponent';
import type { StateSkill } from '@ecs/components/combat/StateSkillsComponent';
import { ACTION_STATES, type ActionPart } from '@animation/locomotion/graph';
import type { HGRPBattle, HGRPMontageClip, HGRPSkill, HGRPSkillAction } from '../formats/battle';

// A character's normal attack and skills (E, Q, the combo skill) as its skill data gives them (battle.json; decompiled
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
  // The ultimate skill (Q)
  ultimate?: ActionPart[];
  // The combo skill (R)
  comboSkill?: ActionPart[];
  // The ultimate's and the combo skill's states that hold the player off, for the seconds of
  // each state's clock until the skill can be interrupted (the client takes no movement or
  // other skill before it)
  holds: Record<string, number>;
}

function skillOf(battle: HGRPBattle, id: string): HGRPSkill {
  const skill = battle.skills[id];
  if (!skill) throw new Error(`[hgrp] battle.json has no skill ${id}`);
  return skill;
}

function actionsOf<K extends HGRPSkillAction['kind']>(skill: HGRPSkill, kind: K) {
  return skill.actions.filter((action): action is TimelineAction<K> => action.kind === kind);
}

// The frame from which the skill can be interrupted (Skill.canInterrupt): its exclusive time
// passed, or a MarkCanInterrupt reached, whichever comes first
function interruptFrame(skill: HGRPSkill): number {
  return Math.min(
    skill.exclusiveFrame,
    ...actionsOf(skill, 'canInterrupt').map((action) => action.start),
  );
}

// The attack segments: normalAttackList, then the skills the attack command reaches from them
// that the list leaves out (a branch)
function segmentsOf(battle: HGRPBattle): string[] {
  const list = battle.bundle.normalAttackList;
  if (!Array.isArray(list) || list.length === 0) {
    throw new Error('[hgrp] battle.json has no normalAttackList');
  }
  const segments = list.map(String);
  for (let i = 0; i < segments.length; i++) {
    for (const cache of actionsOf(skillOf(battle, segments[i]), 'comboCache')) {
      for (const mapping of cache.mappings) {
        if (mapping.cmdType === ATTACK_COMMAND && !segments.includes(mapping.skillId)) {
          segments.push(mapping.skillId);
        }
      }
    }
  }
  return segments;
}

// A skill's animation actions in the order they play, each one part of the action
function animationsOf(battle: HGRPBattle, id: string): TimelineAction<'animation'>[] {
  const skill = skillOf(battle, id);
  // An action that starts once the skill is over never plays
  const animations = actionsOf(skill, 'animation')
    .filter((action) => action.start < skill.durationFrame)
    .sort((a, b) => a.start - b.start);
  if (animations.length === 0) throw new Error(`[hgrp] skill ${id} plays no animation`);
  return animations;
}

function bundleSkillOf(
  battle: HGRPBattle,
  field: 'normalSkillId' | 'ultimateSkillId' | 'comboSkillId',
): string | undefined {
  const id = battle.bundle[field];
  return typeof id === 'string' && id ? id : undefined;
}

/**
 * The combat moves of a character with `battle`'s skill data; `clipName` names a montage's
 * clip in the character's clip pool.
 */
export function hgrpCombat(
  battle: HGRPBattle,
  clipName: (clip: HGRPMontageClip) => string,
): HGRPCombat {
  const segments = segmentsOf(battle);

  const partsOf = (id: string): ActionPart[] => {
    const skill = skillOf(battle, id);
    const animations = animationsOf(battle, id);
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
        loop: clip.loop,
        ...(k > 0 ? { blend: action.blendDuration } : {}),
      };
    });
  };

  const timingOf = (id: string): Omit<AttackComboSegment, 'states'> => {
    const skill = skillOf(battle, id);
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
      exclusive: seconds(interruptFrame(skill)),
      allows: actionsOf(skill, 'allowNext').flatMap((allow) => {
        const next = allow.skills.map(segment).filter((index) => index >= 0);
        return next.length > 0 ? [{ ...window(allow), next }] : [];
      }),
    };
  };

  const holdsOf = (cast: string, id: string): Record<string, number> => {
    const skill = skillOf(battle, id);
    const until = interruptFrame(skill);
    const holds: Record<string, number> = {};
    animationsOf(battle, id).forEach((action, k) => {
      const hold = (until - action.start) / skill.frameRate;
      if (hold > 0) holds[ACTION_STATES.part(cast, k)] = hold;
    });
    return holds;
  };

  const skillId = bundleSkillOf(battle, 'normalSkillId');
  const ultimateId = bundleSkillOf(battle, 'ultimateSkillId');
  const comboSkillId = bundleSkillOf(battle, 'comboSkillId');
  return {
    combo: segments.map(partsOf),
    timing: segments.map(timingOf),
    ...(skillId ? { skill: partsOf(skillId) } : {}),
    ...(ultimateId ? { ultimate: partsOf(ultimateId) } : {}),
    ...(comboSkillId ? { comboSkill: partsOf(comboSkillId) } : {}),
    holds: {
      ...(ultimateId ? holdsOf(ACTION_STATES.ultimate, ultimateId) : {}),
      ...(comboSkillId ? holdsOf(ACTION_STATES.comboSkill, comboSkillId) : {}),
    },
  };
}

/**
 * The skill each attack and skill state of the control mode's graph casts (hgrpCombat's
 * actions, one state per part), with where on the skill's timeline the state begins.
 */
export function hgrpCombatCasts(battle: HGRPBattle): Record<string, StateSkill> {
  const casts: Record<string, StateSkill> = {};
  const add = (cast: string, skill: string) => {
    const { frameRate } = skillOf(battle, skill);
    animationsOf(battle, skill).forEach((action, k) => {
      casts[ACTION_STATES.part(cast, k)] = { skill, cast, offset: action.start / frameRate };
    });
  };
  segmentsOf(battle).forEach((skill, i) => add(ACTION_STATES.attack(i), skill));
  const skill = bundleSkillOf(battle, 'normalSkillId');
  if (skill) add(ACTION_STATES.skill, skill);
  const ultimate = bundleSkillOf(battle, 'ultimateSkillId');
  if (ultimate) add(ACTION_STATES.ultimate, ultimate);
  const comboSkill = bundleSkillOf(battle, 'comboSkillId');
  if (comboSkill) add(ACTION_STATES.comboSkill, comboSkill);
  return casts;
}
