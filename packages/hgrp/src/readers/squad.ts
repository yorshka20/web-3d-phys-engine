import type {
  FollowSpeedRange,
  FollowSpeeds,
  SquadSetting,
} from '@ecs/components/movement/SquadComponent';
import type { HGRPBattle } from '../formats/battle';
import {
  type HGRPAIFollowSetting,
  type HGRPFollowSpeedRange,
  type HGRPGameplaySettings,
} from '../formats/gameplaySettings';
import { unityCurve } from '../formats/curve';

// The squad's formation and follow tuning, in metres and seconds, from the client's
// FormationSetting, AIFollowSetting and AIGlobalSetting (the export's _global/formation.json,
// aiFollow.json, aiGlobal.json). The rules are the client's (FormationManager /
// CharacterFollowGraph / GuardFollowState), ported in ecs systems/movement/squad.ts.

// CharacterFollowBehavior: a character's entity template id, else this entry
const COMMON_FOLLOW = 'common';

/** The squad setting every squad shares. */
export function hgrpSquadSetting({
  formation,
  aiGlobal,
}: Pick<HGRPGameplaySettings, 'formation' | 'aiGlobal'>): SquadSetting {
  if (formation.slotSchemes.length === 0) throw new Error('[hgrp] formation.json has no scheme');
  return {
    // Unity's angle turns toward its +X, the leader's right; ours toward +X, its left: the
    // export's mirror puts the same side under the negated angle
    schemes: formation.slotSchemes.map(({ slots }) =>
      slots.map(({ angle, radius }) => ({ angle: -angle, radius })),
    ),
    slotRefreshInterval: formation.slotRefreshInterval,
    inPosTolerance: formation.inPosTolerance,
    loosePosTolerance: formation.loosePosTolerance,
    teleportDis: formation.teleportDis,
    changeGaitDis: formation.changeGaitDis,
    predictedTime: formation.predictedTime,
    speedRecordTime: formation.speedRecordTime,
    gaitChangeCD: aiGlobal.gaitChangeCD,
  };
}

/**
 * How fast a follower with `battle`'s entity template keeps up with its slot: its own
 * AIFollowSetting entry, else the common one.
 */
export function hgrpFollowSpeeds(
  aiFollow: HGRPAIFollowSetting,
  battle: HGRPBattle | undefined,
): FollowSpeeds {
  const { _keyData: keys, _valueData: values } = aiFollow.followSetting;
  const own = battle ? keys.indexOf(battle.templateId) : -1;
  const index = own >= 0 ? own : keys.indexOf(COMMON_FOLLOW);
  const entry = values[index];
  if (!entry) throw new Error(`[hgrp] aiFollow.json has no ${COMMON_FOLLOW} entry`);
  const key = keys[index];
  const range = (raw: HGRPFollowSpeedRange, gait: string): FollowSpeedRange => ({
    minDistance: raw.minDistance,
    maxDistance: raw.maxDistance,
    speedCurve: unityCurve(raw.speedCurve, `aiFollow ${key} ${gait}`),
  });
  return {
    walk: range(entry.walkSpeedSetting, 'walk'),
    run: range(entry.runSpeedSetting, 'run'),
    sprint: range(entry.sprintSpeedSetting, 'sprint'),
  };
}
