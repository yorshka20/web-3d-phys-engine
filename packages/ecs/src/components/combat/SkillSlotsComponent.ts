import type { SkillKey } from '@animation/locomotion/graph';
import { Component } from '../../core/ecs/Component';

export type { SkillKey };

/**
 * A change of the skill a key casts, made by a skill's cast once its timeline reaches `at`
 * (seconds): for `seconds`, until the cast reaches `until` (or ends first), or for good (the
 * key's own skill from then on). A change that runs out leaves the key to `revertTo` when it
 * names one, else to whatever cast before.
 */
export interface SkillSlotChange {
  at: number;
  key: SkillKey;
  skill: string;
  lifetime:
    | { kind: 'seconds'; seconds: number }
    | { kind: 'window'; until: number }
    | { kind: 'permanent' };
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
  // The changes each skill's cast makes, by skill
  changes?: ReadonlyMap<string, readonly SkillSlotChange[]>;
  // The jumps each skill's cast takes on a signal, by skill
  signals?: ReadonlyMap<string, readonly SkillSignalJump[]>;
  // The skills each skill's cast lets in while it holds the player off, by skill
  allows?: ReadonlyMap<string, readonly SkillAllowWindow[]>;
}

// A change in force
export interface SkillSlotOverride {
  key: SkillKey;
  skill: string;
  // Seconds left (`seconds`), or the cast it lasts within and the cast time it ends at
  // (`window`)
  remaining?: number;
  cast?: number;
  until?: number;
  revertTo?: string;
}

/**
 * The skill each of a character's keys casts (CombatModeSystem keeps it): its own skill, under
 * the changes its casts made, newest first; a combat mode (CombatModeComponent) maps a key
 * between the two. An instant skill on a key is a signal to the cast under way (`signals`).
 */
export class SkillSlotsComponent extends Component {
  static componentName = 'SkillSlots';

  base: Partial<Record<SkillKey, string>> = {};
  keys: Partial<Record<SkillKey, readonly string[]>> = {};
  changes: ReadonlyMap<string, readonly SkillSlotChange[]> = new Map();
  signals: ReadonlyMap<string, readonly SkillSignalJump[]> = new Map();
  allows: ReadonlyMap<string, readonly SkillAllowWindow[]> = new Map();
  overrides: SkillSlotOverride[] = [];
  // The cast last seen and the indices of its changes already made
  seenCast: number | undefined = undefined;
  made = new Set<number>();
  // The jump asked of the graph (its JUMP_PARAM value; 0 for none) and the graph's state when
  // it was asked: the ask holds until the state changes
  jumpAsked = 0;
  jumpState: string | undefined = undefined;

  constructor(props: SkillSlotsProps) {
    super(SkillSlotsComponent.componentName);
    this.assign(props);
  }

  /** The skill `key` casts now, under `mode`'s mapping (the combat mode's, if any). */
  skillFor(key: SkillKey, mode?: Partial<Record<SkillKey, string>>): string | undefined {
    for (let i = this.overrides.length - 1; i >= 0; i--) {
      if (this.overrides[i].key === key) return this.overrides[i].skill;
    }
    return mode?.[key] ?? this.base[key];
  }

  /** Whether the cast of `skill`, `elapsed` seconds in, lets `key` in under `mode`. */
  lets(
    skill: string,
    elapsed: number,
    key: SkillKey,
    mode?: Partial<Record<SkillKey, string>>,
  ): boolean {
    const keySkill = this.skillFor(key, mode);
    if (keySkill === undefined) return false;
    return (this.allows.get(skill) ?? []).some(
      (allow) => allow.start <= elapsed && elapsed < allow.end && allow.skills.includes(keySkill),
    );
  }

  /** Makes `change`, by the cast `cast`. */
  make(change: SkillSlotChange, cast: number): void {
    const { key, skill, lifetime, revertTo } = change;
    if (lifetime.kind === 'permanent') {
      this.base = { ...this.base, [key]: skill };
      this.overrides = this.overrides.filter((override) => override.key !== key);
      return;
    }
    this.overrides.push(
      lifetime.kind === 'seconds'
        ? { key, skill, remaining: lifetime.seconds, revertTo }
        : { key, skill, cast, until: lifetime.until, revertTo },
    );
  }

  /** Ends the overrides run out: the seconds spent, the cast left or past its window. */
  expire(deltaTime: number, cast: number, elapsed: number | undefined): void {
    this.overrides = this.overrides.filter((override) => {
      if (override.remaining !== undefined) override.remaining -= deltaTime;
      const over =
        override.remaining !== undefined
          ? override.remaining <= 0
          : override.cast !== cast || elapsed === undefined || elapsed >= override.until!;
      if (over && override.revertTo)
        this.base = { ...this.base, [override.key]: override.revertTo };
      return !over;
    });
  }

  recreate(props: SkillSlotsProps): void {
    this.reset();
    this.assign(props);
  }

  reset(): void {
    super.reset();
    this.base = {};
    this.keys = {};
    this.changes = new Map();
    this.signals = new Map();
    this.allows = new Map();
    this.overrides = [];
    this.seenCast = undefined;
    this.made = new Set();
    this.jumpAsked = 0;
    this.jumpState = undefined;
  }

  private assign(props: SkillSlotsProps): void {
    this.base = { ...props.base };
    this.keys = props.keys;
    this.changes = props.changes ?? new Map();
    this.signals = props.signals ?? new Map();
    this.allows = props.allows ?? new Map();
  }
}
