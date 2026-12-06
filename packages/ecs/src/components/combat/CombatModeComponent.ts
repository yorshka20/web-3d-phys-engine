import type { SkillKey } from '@animation/locomotion/graph';
import { Component } from '../../core/ecs/Component';

/**
 * A combat mode: while it is on, the character's default behaviour branches — an attack
 * started afresh plays `attack` (a skill of the attack combo) and the keys cast the skills
 * `keys` maps them to. One mode is on per layer; a mode opened on a layer replaces the one on
 * it.
 */
export interface CombatModeDef {
  id: string;
  layer: string;
  attack?: string;
  keys?: Partial<Record<SkillKey, string>>;
  // The graph's bool for the mode's own stand and dodges (MODE_PARAM), raised while it is on;
  // a character in such a mode does not jump
  locomotion?: string;
}

// A cast of `skill` opens `mode` when its timeline reaches `at` seconds (its start without),
// for `seconds` — until a closing closes it without
export interface CombatModeOpening {
  skill: string;
  mode: string;
  at?: number;
  seconds?: number;
}

// A cast of `skill` closes `mode` when its timeline reaches `at` seconds
export interface CombatModeClosing {
  skill: string;
  mode: string;
  at: number;
}

export interface CombatModeProps {
  modes: readonly CombatModeDef[];
  opens: readonly CombatModeOpening[];
  closes?: readonly CombatModeClosing[];
}

/**
 * The combat modes of a character and those on now (CombatModeSystem opens and closes them as
 * the casts' timelines reach their openings and closings, and closes them when their time is
 * up): a time range whose behaviour
 * branches, everything reverting when it ends.
 */
export class CombatModeComponent extends Component {
  static componentName = 'CombatMode';

  modes: ReadonlyMap<string, CombatModeDef> = new Map();
  opens: readonly CombatModeOpening[] = [];
  closes: readonly CombatModeClosing[] = [];
  // The modes on, oldest first, with their seconds left (Infinity until closed)
  active: { mode: CombatModeDef; remaining: number }[] = [];
  // The cast whose openings and closings `reached` counts, and those its timeline has passed
  seenCast = 0;
  reached = new Set<CombatModeOpening | CombatModeClosing>();

  constructor(props: CombatModeProps) {
    super(CombatModeComponent.componentName);
    this.assign(props);
  }

  /** Opens `mode` for `seconds`, in place of the mode on its layer. */
  open(mode: string, seconds = Infinity): void {
    const def = this.modes.get(mode);
    if (!def) throw new Error(`[combat] no mode ${mode}`);
    this.active = this.active.filter((on) => on.mode.layer !== def.layer);
    this.active.push({ mode: def, remaining: seconds });
  }

  /** Closes `mode` if it is on. */
  close(mode: string): void {
    this.active = this.active.filter((on) => on.mode.id !== mode);
  }

  /** The skill a fresh attack plays, by the newest mode that says. */
  get attack(): string | undefined {
    for (let i = this.active.length - 1; i >= 0; i--) {
      const { attack } = this.active[i].mode;
      if (attack) return attack;
    }
    return undefined;
  }

  /** The keys the modes on map, the newest mode's mapping of a key winning. */
  get keys(): Partial<Record<SkillKey, string>> {
    return Object.assign({}, ...this.active.map((on) => on.mode.keys ?? {}));
  }

  recreate(props: CombatModeProps): void {
    this.reset();
    this.assign(props);
  }

  reset(): void {
    super.reset();
    this.modes = new Map();
    this.opens = [];
    this.closes = [];
    this.active = [];
    this.seenCast = 0;
    this.reached = new Set();
  }

  private assign(props: CombatModeProps): void {
    this.modes = new Map(props.modes.map((mode) => [mode.id, mode]));
    this.opens = props.opens;
    this.closes = props.closes ?? [];
  }
}
