import { describe, expect, it } from 'vitest';
import type { HGRPBattle, HGRPMontage, HGRPSkill, HGRPSkillAction } from '../../formats/battle';
import { hgrpClipCasts, hgrpCombat } from '../combat';

const montage = (clip: string, length: number, loop = false): HGRPMontage => ({
  kind: 'clip',
  clips: { main: { clip, folder: 'laevat', length, humanoid: true, loop } },
  transitionDuration: 0,
  fixedDuration: false,
  autoBlendOut: false,
  blendOutTime: 0,
  layerIndex: 0,
});

const animation = (
  start: number,
  end: number,
  name: string,
  { startTime = 0, playbackSpeed = 1, blendDuration = 0 } = {},
): HGRPSkillAction => ({
  kind: 'animation',
  start,
  end,
  montage: name,
  withStep: false,
  blendDuration,
  blendOut: 0,
  duration: 0,
  playbackSpeed,
  startTime,
  exitToIdle: false,
});

const cache = (start: number, end: number, skillId: string): HGRPSkillAction => ({
  kind: 'comboCache',
  start,
  end,
  mappings: [{ cmdType: 0, skillId }],
});

const skill = (
  durationFrame: number,
  exclusiveFrame: number,
  actions: HGRPSkillAction[],
): HGRPSkill => ({
  frameRate: 30,
  durationFrame,
  exclusiveFrame,
  canMove: false,
  canCastInAir: false,
  characterReturnToIdle: true,
  dontInterruptCombo: undefined,
  blackboard: null,
  dummy: { canDummyCast: false, positionOffset: { x: 0, y: 0, z: 0 } },
  actions,
  otherActions: {},
  nestedEffects: 0,
});

// Shaped after laevat's attack1 / attack2 and normal skill, and bounda's attack3 branch
const BATTLE = {
  bundle: {
    normalAttackList: ['a1', 'a2'],
    normalSkillId: 'sk',
    allNormalAttackId: ['a1', 'a2', 'a2_1'],
    allActiveSkillId: ['sk'],
    allPassiveSkillId: [],
  },
  skills: {
    a1: skill(120, 16, [
      cache(0, 33, 'a2'),
      animation(0, 120, 'Attack01'),
      { kind: 'allowNext', start: 10, end: 33, skills: ['a2'] },
    ]),
    a2: skill(105, 22, [
      animation(0, 105, 'Attack02'),
      cache(0, 24, 'a1'),
      cache(24, 30, 'a2_1'),
      cache(24, 30, 'other_attack'),
      { kind: 'allowNext', start: 24, end: 30, skills: ['a2_1', 'other'] },
    ]),
    a2_1: skill(150, 52, [
      animation(0, 8, 'Attack01'),
      animation(8, 18, 'Attack01', { startTime: 0.25, playbackSpeed: 0.5 }),
      // Starts once the skill is over: never plays
      animation(802, 866, 'Attack02'),
    ]),
    other_attack: skill(60, 30, [animation(0, 60, 'OtherAttack')]),
    sk: skill(282, 117, [
      animation(0, 80, 'Skill01', { blendDuration: 0.1 }),
      animation(80, 215, 'Skill01_end', { blendDuration: 0.067 }),
      animation(215, 282, 'Skill01', { startTime: 1.25, blendDuration: 0.1 }),
    ]),
  },
  montages: {
    Attack01: montage('attack_01', 4),
    Attack02: montage('attack_02', 3.5),
    Skill01: montage('normal_skill01', 3.5),
    Skill01_end: montage('normal_skill02', 4.5, true),
  },
} as unknown as HGRPBattle;

const combat = () => hgrpCombat(BATTLE, (clip) => `${clip.folder}/${clip.clip}`);

describe('hgrpCombat', () => {
  it('chains the attack list, then the skills its combo caches branch off to', () => {
    const { combo, timing } = combat();
    expect(combo.map((parts) => parts.map((part) => part.clip))).toEqual([
      ['laevat/attack_01'],
      ['laevat/attack_02'],
      ['laevat/attack_01', 'laevat/attack_01'],
    ]);
    expect(timing[0]).toEqual({
      chains: [{ start: 0, end: 1.1, next: 1 }],
      exclusive: 16 / 30,
      allows: [{ start: 1 / 3, end: 1.1, next: [1] }],
    });
    expect(timing[1].chains).toEqual([
      { start: 0, end: 0.8, next: 0 },
      { start: 0.8, end: 1, next: 2 },
    ]);
    // A skill outside the combo is not a segment
    expect(timing[1].allows).toEqual([{ start: 0.8, end: 1, next: [2] }]);
    expect(timing[2]).toEqual({ chains: [], exclusive: 52 / 30, allows: [] });
  });

  it('plays a skill’s animation actions in turn, each handing over where the next starts, looping as its clip does', () => {
    const { skill, combo } = combat();
    expect(skill).toEqual([
      { clip: 'laevat/normal_skill01', from: 0, to: 80 / 30 / 3.5, speed: 1, loop: false },
      {
        clip: 'laevat/normal_skill02',
        from: 0,
        to: 135 / 30 / 4.5,
        speed: 1,
        loop: true,
        blend: 0.067,
      },
      {
        clip: 'laevat/normal_skill01',
        from: 1.25 / 3.5,
        to: (1.25 + 67 / 30) / 3.5,
        speed: 1,
        loop: false,
        blend: 0.1,
      },
    ]);
    // A slowed part plays its frames at its speed; the last plays to the skill's end at most
    expect(combo[2][1].from).toBeCloseTo(0.25 / 4, 10);
    expect(combo[2][1].to).toBeCloseTo((0.25 + (10 / 30) * 0.5) / 4, 10);
    expect(combo[1][0].to).toBeCloseTo(105 / 30 / 3.5, 10);
  });

  it('leaves out a skill the character does not hold, whose montage another Animator has', () => {
    expect(combat().combo).toHaveLength(3);
    const casts = hgrpClipCasts(BATTLE, (clip) => `${clip.folder}/${clip.clip}`);
    expect(
      Object.values(casts)
        .flat()
        .map((cast) => cast.skill),
    ).not.toContain('other_attack');
  });

  it('refuses a skill with no animation, or a montage it lacks', () => {
    const broken = {
      ...BATTLE,
      bundle: { normalAttackList: ['a1'] },
      montages: {},
    } as unknown as HGRPBattle;
    expect(() => hgrpCombat(broken, (clip) => clip.clip)).toThrow(/no montage Attack01/);
  });
});
