import { Component } from '../../core/ecs/Component';

/**
 * The skill a character is casting, as its action layer reports it: whatever plays the
 * character's actions calls `begin` when a skill starts, writes `elapsed` every frame it goes
 * on, and calls `end` when it stops, run to its end or cut short. A skill begun again, the same
 * one or another, is a new cast (`cast` counts them): whatever the previous cast still held
 * ends at the time it had reached.
 */
export class SkillCastComponent extends Component {
  static componentName = 'SkillCast';

  // The skill id (HGRP battle.json `skills` key); undefined between casts
  skill: string | undefined = undefined;
  // Counts the casts begun, so a recast of the same skill is told from its going on
  cast = 0;
  // Seconds the current cast has played
  elapsed = 0;

  constructor() {
    super(SkillCastComponent.componentName);
  }

  begin(skill: string, elapsed = 0): void {
    this.skill = skill;
    this.cast++;
    this.elapsed = elapsed;
  }

  end(): void {
    this.skill = undefined;
    this.elapsed = 0;
  }

  recreate(): void {
    this.reset();
  }

  reset(): void {
    super.reset();
    this.skill = undefined;
    this.cast = 0;
    this.elapsed = 0;
  }
}
