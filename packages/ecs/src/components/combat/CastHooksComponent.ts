import { Component } from '../../core/ecs/Component';
import type { SkillSlotChange } from './SkillSlotsComponent';

/** A combat side effect a cast makes. */
export type CastHookAction =
  // Opens a combat mode (CombatModeComponent) for `seconds`, until closed without
  | { kind: 'openMode'; mode: string; seconds?: number }
  | { kind: 'closeMode'; mode: string }
  // Changes the skill a key casts (SkillSlotsComponent)
  | { kind: 'changeKey'; change: SkillSlotChange };

/** A cast of `skill` reaching `at` seconds of its timeline (0: as it begins) runs `action`. */
export interface CastHook {
  skill: string;
  at: number;
  action: CastHookAction;
}

export interface CastHooksProps {
  hooks: readonly CastHook[];
}

/**
 * A character's combat side effects, each hooked on a point of a skill's cast: the skills
 * register what their casts do, and CombatModeSystem runs each once per cast as the cast's
 * timeline reaches it — not when the cast jumped over it — in the order registered.
 */
export class CastHooksComponent extends Component {
  static componentName = 'CastHooks';

  bySkill: ReadonlyMap<string, readonly CastHook[]> = new Map();
  // The cast last seen and the hooks it has reached
  seenCast = 0;
  reached = new Set<CastHook>();

  constructor(props: CastHooksProps) {
    super(CastHooksComponent.componentName);
    this.assign(props);
  }

  recreate(props: CastHooksProps): void {
    this.reset();
    this.assign(props);
  }

  reset(): void {
    super.reset();
    this.bySkill = new Map();
    this.seenCast = 0;
    this.reached = new Set();
  }

  private assign({ hooks }: CastHooksProps): void {
    const bySkill = new Map<string, CastHook[]>();
    for (const hook of hooks) bySkill.set(hook.skill, [...(bySkill.get(hook.skill) ?? []), hook]);
    this.bySkill = bySkill;
  }
}
