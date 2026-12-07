import type { SkillKey } from '@animation/locomotion/graph';
import { Component } from '../../core/ecs/Component';
import type { CombatExitReason, CombatLifetime } from './CombatStatesComponent';
import { Layers } from './layers';

export type { SkillKey };

/**
 * A change of the skill a key casts, made by a hook (CombatStatesComponent): for good (the
 * key's own skill from then on), or as a key state of `lifetime` — the key's skill while it is
 * on, leaving the key to `revertTo` (when it names one) as it ends other than released.
 */
export interface SkillSlotChange {
  key: SkillKey;
  skill: string;
  lifetime: CombatLifetime | { kind: 'permanent' };
  revertTo?: string;
}

/**
 * A cast's timeline jumping forward on a signal: while the cast runs between `start` and `end`
 * (seconds), a key whose skill is `on` — an instant skill, one with nothing to play — asks the
 * character's animation graph for jump `jump` (JUMP_PARAM) instead of casting.
 */
export interface SkillSignalJump {
  on: string;
  start: number;
  end: number;
  jump: number;
}

/** Skills a cast lets the player cut it short with between `start` and `end` (seconds). */
export interface SkillAllowWindow {
  start: number;
  end: number;
  skills: readonly string[];
}

export interface SkillSlotsProps {
  // The skill each key casts when nothing changes it
  base: Partial<Record<SkillKey, string>>;
  // The skills the character's graph can cast on each key, in the order its KEY_CAST_PARAMS
  // count them
  keys: Partial<Record<SkillKey, readonly string[]>>;
  // The jumps each skill's cast takes on a signal, by skill
  signals?: ReadonlyMap<string, readonly SkillSignalJump[]>;
  // The skills each skill's cast lets in while it holds the player off, by skill
  allows?: ReadonlyMap<string, readonly SkillAllowWindow[]>;
}

/**
 * The skill each of a character's keys casts (CombatModeSystem tells the graph): its own skill,
 * under the key changes on, newest first; the combat modes on map a key between the two. An
 * instant skill on a key is a signal to the cast under way (`signals`).
 */
export class SkillSlotsComponent extends Component {
  static componentName = 'SkillSlots';

  base: Partial<Record<SkillKey, string>> = {};
  keys: Partial<Record<SkillKey, readonly string[]>> = {};
  signals: ReadonlyMap<string, readonly SkillSignalJump[]> = new Map();
  allows: ReadonlyMap<string, readonly SkillAllowWindow[]> = new Map();
  private changes = new Layers<{ key: SkillKey; skill: string }>();
  // The keys the combat modes on map
  modeKeys = new Layers<Partial<Record<SkillKey, string>>>();
  // The jump asked of the graph (its JUMP_PARAM value; 0 for none) and the graph's state when
  // it was asked: the ask holds until the state changes
  jumpAsked = 0;
  jumpState: string | undefined = undefined;

  constructor(props: SkillSlotsProps) {
    super(SkillSlotsComponent.componentName);
    this.assign(props);
  }

  /** The skill `key` casts now. */
  skillFor(key: SkillKey): string | undefined {
    for (const change of this.changes.newestFirst()) if (change.key === key) return change.skill;
    for (const keys of this.modeKeys.newestFirst()) if (keys[key]) return keys[key];
    return this.base[key];
  }

  /** Whether the cast of `skill`, `elapsed` seconds in, lets `key` in. */
  lets(skill: string, elapsed: number, key: SkillKey): boolean {
    const keySkill = this.skillFor(key);
    if (keySkill === undefined) return false;
    return (this.allows.get(skill) ?? []).some(
      (allow) => allow.start <= elapsed && elapsed < allow.end && allow.skills.includes(keySkill),
    );
  }

  /** Makes `key` cast `skill` from now on. */
  setBase(key: SkillKey, skill: string): void {
    this.base = { ...this.base, [key]: skill };
  }

  /**
   * Makes `key` cast `skill` until the returned function lifts the change, which leaves the key
   * to `revertTo`, if any, unless the change was released.
   */
  change(key: SkillKey, skill: string, revertTo?: string): (reason: CombatExitReason) => void {
    const lift = this.changes.lay({ key, skill });
    return (reason) => {
      lift();
      if (revertTo && reason !== 'released') this.setBase(key, revertTo);
    };
  }

  recreate(props: SkillSlotsProps): void {
    this.reset();
    this.assign(props);
  }

  reset(): void {
    super.reset();
    this.base = {};
    this.keys = {};
    this.signals = new Map();
    this.allows = new Map();
    this.changes.clear();
    this.modeKeys.clear();
    this.jumpAsked = 0;
    this.jumpState = undefined;
  }

  private assign(props: SkillSlotsProps): void {
    this.base = { ...props.base };
    this.keys = props.keys;
    this.signals = props.signals ?? new Map();
    this.allows = props.allows ?? new Map();
  }
}
