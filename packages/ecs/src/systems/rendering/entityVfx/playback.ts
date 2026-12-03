import type { EntityVfx } from '@renderer/assets/vfx/entityTypes';

/**
 * The client's entity render VFX state machine (EntityVFXControllerStateBase and
 * EntityVFXAdditiveMaterialController.Tick share it), folded from the play / stop calls an
 * entity received instead of ticked: what is playing at clock time `now`, and since when, is a
 * function of the calls up to `now` alone, so a clock that runs backwards (a clip seeked back)
 * shows the state of that earlier time.
 *
 * States: Start runs `duration`, then either loops (Loop, until stopped) or stops itself; a
 * stop that is not forced plays the end curves for `endDuration` first (Ending) when the
 * effect has them, else ends at once. Times in clock seconds.
 *
 * An effect whose writes outlive it (`holdsWrites`: set-params writing into material instances
 * without restoring them) stays in the playing set past its FinalStop, `final`, so its last
 * writes keep applying until it is played again.
 */

export interface EntityVfxEvent {
  kind: 'play' | 'stop';
  name: string;
  at: number;
  // The EntityRenderHelper called (EntityRenderVfxComponent.instanceHelpers); each runs its own
  // state machine
  helper: number;
  // Stop(forceStop): skip the end curves
  force: boolean;
}

export interface EntityVfxPlayback {
  name: string;
  effect: EntityVfx;
  playAt: number;
  // Clock time the effect entered Ending, when it has by `now`
  endAt: number | undefined;
  // Past its FinalStop by `now`: only an effect that holds its writes is still listed then
  finalAt: number | undefined;
}

interface Instance {
  name: string;
  effect: EntityVfx;
  playAt: number;
  // Entered or will enter Ending (only an effect with end curves ever does)
  endAt: number | undefined;
  // Leaves the playing set (FinalStop)
  finalAt: number;
}

export const holdsWrites = (effect: EntityVfx): boolean =>
  effect.kind === 'setParams' && !effect.restoreOnStop;

// StateBase.Stop(false): Ending only when there is an end to play
export const playsEndCurves = (effect: EntityVfx): boolean =>
  effect.useEndCurve && effect.endDuration > 0;

function start(name: string, effect: EntityVfx, at: number): Instance {
  if (effect.loop) return { name, effect, playAt: at, endAt: undefined, finalAt: Infinity };
  // Start past its duration without loop: `endDuration <= 0 ? FinalStop() : Stop(false)`
  const end = at + Math.max(effect.duration, 0);
  return playsEndCurves(effect)
    ? { name, effect, playAt: at, endAt: end, finalAt: end + effect.endDuration }
    : { name, effect, playAt: at, endAt: undefined, finalAt: end };
}

// EntityVFX._ResolveKeywordConflictsAndActivate: a keyword (dissolve) effect starting stops
// the active keyword effects it cannot share the materials with, forced.
function resolveKeywordConflicts(playing: Map<string, Instance>, incoming: EntityVfx): void {
  if (incoming.kind !== 'dissolve') return;
  for (const [name, other] of playing) {
    if (other.effect.kind !== 'dissolve') continue;
    if (!incoming.allowSimultaneous) {
      playing.delete(name);
    } else if (!other.effect.allowSimultaneous) {
      for (const [n, o] of playing) if (o.effect.kind === 'dissolve') playing.delete(n);
      return;
    } else if ((incoming.rendererMask & other.effect.rendererMask) !== 0) {
      playing.delete(name);
    }
  }
}

/** The effects playing at `now`, in the order they (re)started. */
export function resolvePlayback(
  effects: (name: string) => EntityVfx | undefined,
  events: readonly EntityVfxEvent[],
  now: number,
): EntityVfxPlayback[] {
  const playing = new Map<string, Instance>();
  const expire = (t: number) => {
    for (const [name, instance] of playing) {
      if (instance.finalAt <= t && !holdsWrites(instance.effect)) playing.delete(name);
    }
  };
  // Array.prototype.sort is stable: calls at one time apply in the order they were made
  const due = events.filter((e) => e.at <= now).sort((a, b) => a.at - b.at);
  for (const event of due) {
    expire(event.at);
    const effect = effects(event.name);
    if (!effect) continue;
    if (event.kind === 'play') {
      // A keyword effect already active, or any playing effect, replays: its times restart
      if (!playing.has(event.name)) resolveKeywordConflicts(playing, effect);
      playing.delete(event.name);
      playing.set(event.name, start(event.name, effect, event.at));
      continue;
    }
    const instance = playing.get(event.name);
    if (!instance || instance.finalAt <= event.at) continue;
    if (event.force || !playsEndCurves(effect)) {
      if (holdsWrites(effect)) {
        // FinalStop straight from Start: the scheduled Ending never happens
        if (instance.endAt === undefined || instance.endAt > event.at) instance.endAt = undefined;
        instance.finalAt = event.at;
      } else playing.delete(event.name);
    } else if (instance.endAt === undefined || instance.endAt > event.at) {
      // Entering Ending; a stop while already ending changes nothing (endPassTime runs on)
      instance.endAt = event.at;
      instance.finalAt = event.at + effect.endDuration;
    }
  }
  expire(now);
  return [...playing.values()].map(({ name, effect, playAt, endAt, finalAt }) => ({
    name,
    effect,
    playAt,
    endAt: endAt !== undefined && endAt <= now ? endAt : undefined,
    finalAt: finalAt <= now ? finalAt : undefined,
  }));
}

export interface EntityVfxTimes {
  // Start state's passTime, clamped to duration
  passTime: number;
  // Time spent in Loop, when the effect reached it
  loopTime: number | undefined;
  // Ending's endPassTime, when ending
  endTime: number | undefined;
}

export function playbackTimes(playback: EntityVfxPlayback, now: number): EntityVfxTimes {
  const { effect, playAt, endAt, finalAt } = playback;
  const run = (endAt ?? finalAt ?? now) - playAt;
  const duration = Math.max(effect.duration, 0);
  return {
    passTime: Math.min(Math.max(run, 0), duration),
    loopTime: effect.loop && run > duration ? run - duration : undefined,
    endTime: endAt !== undefined ? Math.min(now - endAt, effect.endDuration) : undefined,
  };
}
