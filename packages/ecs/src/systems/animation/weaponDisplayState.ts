/**
 * The client's display weapon state machine (Character Info / UI model, CharUIModelMono): a
 * weapon is shown, hidden, or between the two while its appear / disappear entity render VFX
 * play. Driven once per frame by the clip's `WeaponHide` parameter, in the order the client
 * ticks it (_TrySetWeaponStateByCurveValue, then _TickWeaponVFX).
 *
 * The FORCE_* states the UI pages set through Lua are not here: no client code that sets them
 * survives in the decompiled source.
 */
export enum WeaponDisplayState {
  Hide = 0,
  Show = 1,
  AnimateHide = 2,
  AnimateShow = 3,
}

// _TrySetWeaponStateByCurveValue: the weapon is wanted while WeaponHide <= 0.01
export const WEAPON_SHOWN_AT_MOST = 0.01;

/** What a transition does to the weapon's appear / disappear effects (WeaponBundle). */
export interface WeaponDisplayTransition {
  state: WeaponDisplayState;
  // The bundle stops both effect lists on every transition; then it plays at most one
  play: 'appear' | 'disappear' | undefined;
}

/** Whether the weapon is drawn in `state` (WeaponBundle.SwitchWeaponState: only HIDE hides it). */
export function weaponDrawn(state: WeaponDisplayState): boolean {
  return state !== WeaponDisplayState.Hide;
}

/** The state a weapon rests in with no transition behind it: the clip's wish, settled. */
export function settledWeaponState(weaponHide: number): WeaponDisplayState {
  return weaponHide <= WEAPON_SHOWN_AT_MOST ? WeaponDisplayState.Show : WeaponDisplayState.Hide;
}

/**
 * One client frame of the state machine. `vfxTime` is the seconds since the last transition
 * (m_vfxTime), `delta` the frame's time step. Returns the frame's transitions in order (a
 * weapon put away with a disappear delay shorter than the frame goes through both) and the
 * state's time after the frame.
 */
export function stepWeaponDisplay(
  state: WeaponDisplayState,
  vfxTime: number,
  weaponHide: number,
  delta: number,
  disappearDuration: number,
): { transitions: WeaponDisplayTransition[]; state: WeaponDisplayState; vfxTime: number } {
  const transitions: WeaponDisplayTransition[] = [];
  let transition: WeaponDisplayTransition | undefined;
  if (weaponHide <= WEAPON_SHOWN_AT_MOST) {
    if (state !== WeaponDisplayState.AnimateShow && state !== WeaponDisplayState.Show) {
      transition = { state: WeaponDisplayState.AnimateShow, play: 'appear' };
    }
  } else if (state === WeaponDisplayState.Show || state === WeaponDisplayState.AnimateShow) {
    // SwitchWeaponState ignores ANIMATE_HIDE from HIDE (and repeats of itself)
    transition = { state: WeaponDisplayState.AnimateHide, play: 'disappear' };
  }
  if (transition) {
    transitions.push(transition);
    state = transition.state;
    vfxTime = 0;
  }
  // _TickWeaponVFX: the time runs on the frame a transition happens in too
  vfxTime += delta;
  if (state === WeaponDisplayState.AnimateHide && vfxTime >= disappearDuration) {
    transitions.push({ state: WeaponDisplayState.Hide, play: undefined });
    return { transitions, state: WeaponDisplayState.Hide, vfxTime: 0 };
  }
  return { transitions, state, vfxTime };
}

// The client ticks once per frame; the viewer replays its frames at a fixed rate on the host's
// clip clock, so a paused or sought clip shows the state its play reaches
export const WEAPON_DISPLAY_STEP = 1 / 60;

/** A transition, on the timeline's own clock. */
export interface WeaponDisplayEvent {
  at: number;
  transition: WeaponDisplayTransition;
}

/** What a timeline reads of the host's playing clip. */
export interface WeaponDisplayClip {
  // Identity of the playing clip; another one is a clip change
  clip: object;
  // The clip's played seconds (SkeletonComponent.elapsed)
  elapsed: number;
  // WeaponHide at a played time; undefined when the clip does not carry the parameter
  weaponHide(played: number): number | undefined;
  // Whether the weapon is drawn while the clip does not drive WeaponHide (the viewer's rule
  // for those clips); the state rests there, so a clip that drives it starts from it
  undriven: boolean;
}

/**
 * The state machine run over a host's clip play. Its clock (`time`) is the host's play since
 * the timeline last restarted: it runs on across clip changes — the state and its pending
 * disappear carry into the next clip, as the client's run through Animator states — and
 * restarts when the play is sought back (or on `restart()`), settling on what the clip wants at
 * its start with no transition behind it.
 */
export class WeaponDisplayTimeline {
  state = WeaponDisplayState.Hide;
  // Whether the playing clip drives WeaponHide; when it does not, the state follows `undriven`
  driven = false;
  private vfxTime = 0;
  private clip: object | undefined = undefined;
  // Frames replayed: of the playing clip, and since the restart (counted, not summed, so a
  // long play does not drift off the clip's played time)
  private playedFrames = 0;
  private frames = 0;
  private restartPending = true;

  /** Seconds of play since the timeline restarted: the clock its events are on. */
  get time(): number {
    return this.frames * WEAPON_DISPLAY_STEP;
  }

  restart(): void {
    this.restartPending = true;
  }

  /**
   * Runs the client's frames up to the clip's played time. Returns the transitions they made,
   * or 'restarted' when the timeline started over (its earlier events no longer hold).
   */
  update(
    clip: WeaponDisplayClip,
    disappearDuration: number,
  ): { restarted: boolean; events: WeaponDisplayEvent[] } {
    const events: WeaponDisplayEvent[] = [];
    let restarted = false;
    const sought =
      clip.clip === this.clip && clip.elapsed < this.playedFrames * WEAPON_DISPLAY_STEP;
    if (this.restartPending || sought) {
      restarted = true;
      this.restartPending = false;
      this.frames = 0;
      this.playedFrames = 0;
      this.vfxTime = 0;
      const start = clip.weaponHide(0);
      this.state =
        start === undefined
          ? clip.undriven
            ? WeaponDisplayState.Show
            : WeaponDisplayState.Hide
          : settledWeaponState(start);
    } else if (clip.clip !== this.clip) {
      this.playedFrames = 0;
    }
    this.clip = clip.clip;

    while ((this.playedFrames + 1) * WEAPON_DISPLAY_STEP <= clip.elapsed) {
      this.playedFrames++;
      this.frames++;
      const hide = clip.weaponHide(this.playedFrames * WEAPON_DISPLAY_STEP);
      if (hide === undefined) {
        this.state = clip.undriven ? WeaponDisplayState.Show : WeaponDisplayState.Hide;
        this.vfxTime = 0;
        continue;
      }
      const next = stepWeaponDisplay(
        this.state,
        this.vfxTime,
        hide,
        WEAPON_DISPLAY_STEP,
        disappearDuration,
      );
      this.state = next.state;
      this.vfxTime = next.vfxTime;
      for (const transition of next.transitions) events.push({ at: this.time, transition });
    }
    this.driven = clip.weaponHide(this.playedFrames * WEAPON_DISPLAY_STEP) !== undefined;
    return { restarted, events };
  }
}
