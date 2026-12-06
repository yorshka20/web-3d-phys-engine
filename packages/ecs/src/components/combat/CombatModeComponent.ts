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
}

// Casting `skill` opens `mode` for `seconds`
export interface CombatModeOpening {
  skill: string;
  mode: string;
  seconds: number;
}

export interface CombatModeProps {
  modes: readonly CombatModeDef[];
  opens: readonly CombatModeOpening[];
}

/**
 * The combat modes of a character and those on now (CombatModeSystem opens them on the casts
 * that open them and closes them when their time is up): a time range whose behaviour
 * branches, everything reverting when it ends.
 */
export class CombatModeComponent extends Component {
  static componentName = 'CombatMode';

  modes: ReadonlyMap<string, CombatModeDef> = new Map();
  opens: readonly CombatModeOpening[] = [];
  // The modes on, oldest first, with their seconds left
  active: { mode: CombatModeDef; remaining: number }[] = [];

  constructor(props: CombatModeProps) {
    super(CombatModeComponent.componentName);
    this.assign(props);
  }

  /** Opens `mode` for `seconds`, in place of the mode on its layer. */
  open(mode: string, seconds: number): void {
    const def = this.modes.get(mode);
    if (!def) throw new Error(`[combat] no mode ${mode}`);
    this.active = this.active.filter((on) => on.mode.layer !== def.layer);
    this.active.push({ mode: def, remaining: seconds });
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
    this.active = [];
  }

  private assign(props: CombatModeProps): void {
    this.modes = new Map(props.modes.map((mode) => [mode.id, mode]));
    this.opens = props.opens;
  }
}
