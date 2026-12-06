import { slotPosition } from '@ecs/systems/movement/squad';
import { describe, expect, it } from 'vitest';
import type { HGRPBattle } from '../../formats/battle';
import type { UnityAnimationCurve } from '../../formats/curve';
import type { HGRPAIFollowSetting, HGRPFormationSetting } from '../../formats/gameplaySettings';
import { hgrpFollowSpeeds, hgrpSquadSetting } from '../squad';

// _global/formation.json's fields the squad reads
const FORMATION: HGRPFormationSetting = {
  slotSchemes: [
    { slots: [{ angle: 250, radius: 3 }] },
    {
      slots: [
        { angle: 120, radius: 2 },
        { angle: 240, radius: 2 },
      ],
    },
  ],
  slotRefreshInterval: 0.8,
  inPosTolerance: 3,
  loosePosTolerance: 5,
  teleportDis: 20,
  changeGaitDis: 3,
  predictedTime: 1,
  speedRecordTime: 1,
};

const curve = (start: number): UnityAnimationCurve => ({
  m_Curve: [
    { time: 0, value: start, inSlope: 0, outSlope: 0, weightedMode: 0 },
    { time: 1, value: 1, inSlope: 0, outSlope: 0, weightedMode: 0 },
  ],
  m_PreInfinity: 2,
  m_PostInfinity: 2,
});
const range = (minDistance: number, start: number) => ({
  minDistance,
  maxDistance: minDistance + 4,
  speedCurve: curve(start),
});
const AI_FOLLOW: HGRPAIFollowSetting = {
  followSetting: {
    _keyData: ['common', 'chr_0038_purrche'],
    _valueData: [
      {
        walkSpeedSetting: range(3, 0.75),
        runSpeedSetting: range(5, 0.9),
        sprintSpeedSetting: range(8, 0.9),
      },
      {
        walkSpeedSetting: range(3, 0.5),
        runSpeedSetting: range(4, 0.9),
        sprintSpeedSetting: range(7, 0.8),
      },
    ],
  },
};

describe('hgrpSquadSetting', () => {
  it('keeps each slot on the leader’s side it is on in the client', () => {
    const setting = hgrpSquadSetting({ formation: FORMATION, aiGlobal: { gaitChangeCD: 1 } });
    expect(setting.gaitChangeCD).toBe(1);
    expect(setting.schemes.map((slots) => slots.length)).toEqual([1, 2]);
    // Unity's 250° from forward toward its right is behind on the left. Facing +Z here, the
    // left is +X (yaw turns left toward +X)
    const [x, z] = slotPosition([0, 0], [0, 1], setting.schemes[0][0], 1);
    expect(x).toBeGreaterThan(0);
    expect(z).toBeLessThan(0);
    expect(Math.hypot(x, z)).toBeCloseTo(3, 10);
    // Unity's 120° is behind on the right: −X here
    expect(slotPosition([0, 0], [0, 1], setting.schemes[1][0], 1)[0]).toBeLessThan(0);
  });
});

describe('hgrpFollowSpeeds', () => {
  it('takes the character’s own entry by its entity template, else the common one', () => {
    const purrche = { templateId: 'chr_0038_purrche' } as HGRPBattle;
    const laevat = { templateId: 'chr_0016_laevat' } as HGRPBattle;
    expect(hgrpFollowSpeeds(AI_FOLLOW, purrche).run.minDistance).toBe(4);
    expect(hgrpFollowSpeeds(AI_FOLLOW, purrche).walk.speedCurve(0)).toBe(0.5);
    expect(hgrpFollowSpeeds(AI_FOLLOW, laevat).run.minDistance).toBe(5);
    expect(hgrpFollowSpeeds(AI_FOLLOW, undefined).walk.speedCurve(0)).toBe(0.75);
    expect(hgrpFollowSpeeds(AI_FOLLOW, undefined).walk.speedCurve(1)).toBe(1);
  });
});
