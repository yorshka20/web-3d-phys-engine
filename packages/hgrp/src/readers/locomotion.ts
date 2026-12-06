import { sampleClipParameter, animatorHash } from '@animation/clip/parameters';
import type { AnimationClip } from '@animation/clip/types';
import {
  type ActionPart,
  FOOT_CURVE,
  type FootedClip,
  type JumpKind,
  type LocomotionFoot,
  type LocomotionGait,
  type LocomotionSet,
} from '@animation/locomotion/graph';

// The HGRP export's names of a body type's shared locomotion clips (`_common/<bodyType>`), by
// the role each plays in the locomotion graph; the names are the part after the body type's
// prefix.

export const LOCOMOTION_STAND = 'idle_loop';
const CYCLES: Record<LocomotionGait, string> = {
  walk: 'walk_loop',
  run: 'run_loop',
  sprint: 'sprint_loop',
};
const GAITS = ['walk', 'run', 'sprint'] as const;
const FEET = ['l', 'r'] as const;

/**
 * The starts out of a stand, by the turn toward the asked direction they are animated for
 * (radians, positive to the left: the clip turns the body by that much before it steps off).
 * A walk starts at 0°, 90° or 180° either way; a run or a sprint ahead, or over a shoulder
 * into the back half.
 */
const STARTS: Record<LocomotionGait, readonly { clip: string; turn: number }[]> = {
  walk: [
    { clip: 'walk_start_r_0_l', turn: 0 },
    { clip: 'walk_start_l_90_r', turn: Math.PI / 2 },
    { clip: 'walk_start_r_90_l', turn: -Math.PI / 2 },
    { clip: 'walk_start_l_180_r', turn: Math.PI },
    { clip: 'walk_start_r_180_l', turn: -Math.PI },
  ],
  run: [
    { clip: 'run_start_l', turn: 0 },
    { clip: 'run_start_lb', turn: (3 * Math.PI) / 4 },
    { clip: 'run_start_rb', turn: (-3 * Math.PI) / 4 },
  ],
  sprint: [
    { clip: 'sprint_start_l', turn: 0 },
    { clip: 'sprint_start_lb', turn: (3 * Math.PI) / 4 },
    { clip: 'sprint_start_rb', turn: (-3 * Math.PI) / 4 },
  ],
};
// The turns on the spot, by the turn they are animated for (radians, positive to the left)
const TURNS: readonly { clip: string; at: number }[] = [
  { clip: 'idle_turn_r_180', at: -Math.PI },
  { clip: 'idle_turn_r_90', at: -Math.PI / 2 },
  { clip: 'idle_turn_l_0', at: 0 },
  { clip: 'idle_turn_l_90', at: Math.PI / 2 },
  { clip: 'idle_turn_l_180', at: Math.PI },
];
// The turns about on the move, toward the side the clip turns to (`l` turns left). A run
// turns about with the sprint's: the set has no run pivot.
const PIVOTS: Record<'walk' | 'sprint', Record<LocomotionFoot, string>> = {
  walk: { l: 'walk_pivot_l', r: 'walk_pivot_r' },
  sprint: { l: 'sprint_pivot_l', r: 'sprint_pivot_r' },
};
// The stops, one per foot it plants; a body type may lack one or both of a gait's
const STOPS: Record<LocomotionGait, readonly string[]> = {
  walk: ['walk_stop_l', 'walk_stop_r'],
  run: ['run_stop_l', 'run_stop_r'],
  sprint: ['sprint_stop_l', 'sprint_stop_r'],
};
// The jumps by the ground speed they take off or land at, each with a clip per foot (suffixed
// `_l` / `_r`: the leg it holds up through the flight)
const JUMP_STARTS: Partial<Record<JumpKind, string>> = {
  idle: 'idle_jump_start',
  run: 'run_jump_start',
  sprint: 'sprint_jump_start',
};
const JUMP_LANDS: Partial<Record<JumpKind, string>> = {
  idle: 'idle_jump_land',
  walk: 'walk_jump_land',
  run: 'run_jump_land',
  sprint: 'sprint_jump_land',
};
const FALL = 'fall_loop';
// The dodges: forward (asked on the move) and back (from a stand). Each comes as `_l` / `_r`
// with the same root motion and foot marks, and as `_01` / `_02` variants; which of them the
// game plays is in its dodge skill's data, which the export lacks, so the first stands for all
const DODGES = { forward: 'battle_dodge_f_l', back: 'battle_dodge_b_l' } as const;
// The dash a tap of the dodge key makes on the move, off either foot (`_l` / `_r`)
const DASH = 'sprint_dash';
const footed = (clip: string, foot: LocomotionFoot) => `${clip}_${foot}`;

/** Every clip name a locomotion set may use; a body type has a subset of them. */
export const LOCOMOTION_CLIPS: readonly string[] = [
  LOCOMOTION_STAND,
  ...Object.values(CYCLES),
  ...TURNS.map((turn) => turn.clip),
  ...Object.values(PIVOTS).flatMap((sides) => Object.values(sides)),
  ...GAITS.flatMap((gait) => [...STARTS[gait].map((start) => start.clip), ...STOPS[gait]]),
  ...Object.values(DODGES),
  ...[...Object.values(JUMP_STARTS), ...Object.values(JUMP_LANDS), FALL, DASH].flatMap((clip) =>
    FEET.map((foot) => footed(clip, foot)),
  ),
];

/**
 * A body type's locomotion set. `clip` gives a clip by its name in the table, undefined where
 * the body type lacks it; `named` gives the name the graph plays it by.
 */
export function hgrpLocomotionSet(
  bodyType: string,
  clip: (name: string) => AnimationClip | undefined,
  named: (name: string) => string,
): LocomotionSet {
  const has = (name: string) => clip(name) !== undefined;
  const needed = (name: string): string => {
    if (!has(name)) throw new Error(`[hgrp] ${bodyType} has no ${name}`);
    return named(name);
  };
  const footHash = animatorHash(FOOT_CURVE);
  const footedClip = (name: string): FootedClip | undefined => {
    const found = clip(name);
    return found && { clip: named(name), foot: sampleClipParameter(found.parameters, footHash, 0) };
  };
  const byFoot = <T>(of: (foot: LocomotionFoot) => T | undefined) => {
    const sides: Partial<Record<LocomotionFoot, T>> = {};
    for (const foot of FEET) {
      const value = of(foot);
      if (value !== undefined) sides[foot] = value;
    }
    return sides;
  };
  const jumpClips = (table: Partial<Record<JumpKind, string>>) => {
    const kinds: Partial<Record<JumpKind, Partial<Record<LocomotionFoot, FootedClip>>>> = {};
    for (const [kind, name] of Object.entries(table) as [JumpKind, string][]) {
      kinds[kind] = byFoot((foot) => footedClip(footed(name, foot)));
    }
    return kinds;
  };
  const map = <T>(of: (gait: LocomotionGait) => T) =>
    Object.fromEntries(GAITS.map((gait) => [gait, of(gait)])) as Record<LocomotionGait, T>;

  return {
    idle: needed(LOCOMOTION_STAND),
    cycles: map((gait) => needed(CYCLES[gait])),
    starts: map((gait) =>
      STARTS[gait]
        .filter((start) => has(start.clip))
        .map((start) => ({ clip: named(start.clip), turn: start.turn })),
    ),
    stops: map((gait) => STOPS[gait].filter(has).map(named)),
    turns: TURNS.filter((turn) => has(turn.clip)).map((turn) => ({
      clip: named(turn.clip),
      at: turn.at,
    })),
    pivots: {
      walk: byFoot((side) => (has(PIVOTS.walk[side]) ? named(PIVOTS.walk[side]) : undefined)),
      sprint: byFoot((side) => (has(PIVOTS.sprint[side]) ? named(PIVOTS.sprint[side]) : undefined)),
    },
    jumps: {
      starts: jumpClips(JUMP_STARTS),
      falls: byFoot((foot) => (has(footed(FALL, foot)) ? named(footed(FALL, foot)) : undefined)),
      lands: jumpClips(JUMP_LANDS),
    },
    actions: {
      combo: [],
      dodge: {
        forward: has(DODGES.forward) ? named(DODGES.forward) : undefined,
        back: has(DODGES.back) ? named(DODGES.back) : undefined,
      },
      dash: byFoot((foot) => footedClip(footed(DASH, foot))),
    },
  };
}

// A character's own combat clips (`A_actor_<actor>_battle_*`, the actor's id has no `_`): the
// normal attack's segments, numbered in combo order (`attack_01` or `attack01`), and the
// skill. A variant's (`A_actor_<actor>_customized_battle_*`) is not the character's own move
// set. A skill animated in parts is numbered (`normal_skill01`, `normal_skill02`); its first
// part stands for it.
const ATTACK_CLIP = /^A_actor_[^_]+_battle_attack_?(\d+)$/;
const SKILL_CLIP = /^A_actor_[^_]+_battle_normal_skill(\d*)$/;

/**
 * The normal attack and the skill among a character's own clip names, for a character without
 * skill data (combat.ts reads them from it): each a whole clip.
 */
export function hgrpActionClips(names: readonly string[]): {
  combo: ActionPart[][];
  skill?: ActionPart[];
} {
  const numbered = (pattern: RegExp) =>
    names
      .map((name) => ({ name, match: pattern.exec(name) }))
      .filter((entry): entry is { name: string; match: RegExpExecArray } => entry.match !== null)
      .sort((a, b) => Number(a.match[1]) - Number(b.match[1]))
      .map((entry) => entry.name);
  const skill = numbered(SKILL_CLIP)[0];
  return {
    combo: numbered(ATTACK_CLIP).map((clip) => [{ clip }]),
    ...(skill ? { skill: [{ clip: skill }] } : {}),
  };
}

// A character's own personality clips (`A_actor_<actor>_<gait>_loop_additive`): the client's
// LoopBodyAddLayer plays them additively over the body type's locomotion, by gait
const PERSONALITY_CLIP = /^A_actor_[^_]+_(idle|walk|run|sprint)_loop_additive$/;

/** The personality clips among a character's own clip names, by the gait each adds to. */
export function hgrpPersonalityClips(
  names: readonly string[],
): NonNullable<LocomotionSet['personality']> {
  const personality: NonNullable<LocomotionSet['personality']> = {};
  for (const name of names) {
    const gait = PERSONALITY_CLIP.exec(name)?.[1] as 'idle' | LocomotionGait | undefined;
    if (gait) personality[gait] = name;
  }
  return personality;
}
