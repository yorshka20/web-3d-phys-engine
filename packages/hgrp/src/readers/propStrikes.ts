import type { SkillKey } from '@animation/locomotion/graph';
import type { StrikeEffect } from '@ecs/components/combat/PropStrikesComponent';

// What a character's skills do to the loose physics props (PropStrikesComponent), per hit of
// the skill's timeline (its damage actions). The skill data says when a skill hits and how far
// it reaches, not how it moves loose objects: the effect and its tuning are the engine's own,
// written here: every attack sweeps with the weapon's blade, and a skill on a key does what
// its character's entry says, by template id and key.

export type HGRPStrikeRule = {
  kind: 'pull';
  // The skill's blackboard entry holding the reach, metres
  radius: { blackboard: string };
  share: number;
  flight: number;
  center: 'caster' | 'spawned';
};

export const HGRP_PROP_STRIKES: Readonly<
  Record<string, Partial<Record<SkillKey, HGRPStrikeRule>>>
> = {
  // The skill gathers what is around the point it is released at, in pulses
  chr_0013_aglina: {
    skill: {
      kind: 'pull',
      radius: { blackboard: 'radius' },
      share: 0.85,
      flight: 0.45,
      center: 'spawned',
    },
  },
};

// A blade carries what it hits on at most of its speed (a share), and throws it up (m/s)
export const HGRP_ATTACK_SWEEP: StrikeEffect = { kind: 'sweep', transfer: 0.7, lift: 2.5 };
