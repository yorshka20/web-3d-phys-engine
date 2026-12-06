import { Component } from '../../core/ecs/Component';

/** A write to the weapon's own animation graph: a trigger raised, or a parameter set. */
export type SkillWeaponParameterWrite =
  | { kind: 'trigger'; param: string }
  | { kind: 'set'; param: string; value: number | boolean };

/**
 * What a weapon's own animation graph gets during a cast: `set` when the cast reaches `start`,
 * `onEnd` when it reaches `end`, `onInterrupt` when it stops between the two (seconds into the
 * cast).
 */
export interface SkillWeaponAnimation {
  start: number;
  end: number;
  set: SkillWeaponParameterWrite;
  onEnd?: SkillWeaponParameterWrite;
  onInterrupt?: SkillWeaponParameterWrite;
}

/** What one skill's timeline does to the weapon. */
export interface SkillWeaponTimeline {
  // From `start` seconds into the cast on the weapon shows or hides, until the cast ends; in
  // timeline order, so the last one begun holds
  visibility: readonly { start: number; visible: boolean }[];
  animations: readonly SkillWeaponAnimation[];
}

export interface SkillWeaponProps {
  // The entity whose casts (SkillCastComponent) drive the weapon, and whose clips tell its
  // weapon state
  host: string;
  bySkill: ReadonlyMap<string, SkillWeaponTimeline>;
  // Whether the weapon shows when no cast says otherwise, in the host's idle and fight states
  shown: { idle: boolean; fight: boolean };
  // The host is in its fight state while the clip it plays is named like this
  fightClip: RegExp;
}

/**
 * A weapon that a character's skills show, hide and animate (SkillWeaponSystem): the client's
 * CharWeaponVisibleAction and CharWeaponAnimationAction on a weapon with its own Animator, such
 * as a mount the character rides in a skill. The weapon entity carries this, its own animation
 * graph and its render component.
 */
export class SkillWeaponComponent extends Component {
  static componentName = 'SkillWeapon';

  host = '';
  bySkill: ReadonlyMap<string, SkillWeaponTimeline> = new Map();
  shown = { idle: false, fight: false };
  fightClip: RegExp = /$^/;
  // The host's cast as last seen: its count, its skill and how far it had played
  seenCast = 0;
  seenSkill: string | undefined = undefined;
  seenElapsed = Number.NEGATIVE_INFINITY;

  constructor(props: SkillWeaponProps) {
    super(SkillWeaponComponent.componentName);
    this.assign(props);
  }

  private assign(props: SkillWeaponProps): void {
    this.host = props.host;
    this.bySkill = props.bySkill;
    this.shown = { ...props.shown };
    this.fightClip = props.fightClip;
  }

  recreate(props: SkillWeaponProps): void {
    this.reset();
    this.assign(props);
  }

  reset(): void {
    super.reset();
    this.host = '';
    this.bySkill = new Map();
    this.shown = { idle: false, fight: false };
    this.fightClip = /$^/;
    this.seenCast = 0;
    this.seenSkill = undefined;
    this.seenElapsed = Number.NEGATIVE_INFINITY;
  }
}
