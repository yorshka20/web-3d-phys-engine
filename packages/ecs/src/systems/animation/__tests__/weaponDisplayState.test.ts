import { describe, expect, it } from 'vitest';
import {
  stepWeaponDisplay,
  WEAPON_DISPLAY_STEP,
  WeaponDisplayClip,
  WeaponDisplayEvent,
  WeaponDisplayState,
  WeaponDisplayTimeline,
} from '../weaponDisplayState';

const { Hide, Show, AnimateHide, AnimateShow } = WeaponDisplayState;

describe('stepWeaponDisplay', () => {
  it('shows from hidden with the appear effect', () => {
    const step = stepWeaponDisplay(Hide, 0, 0, 0.1, 0.5);
    expect(step.transitions).toEqual([{ state: AnimateShow, play: 'appear' }]);
    expect(step.state).toBe(AnimateShow);
  });

  it('stays shown, wanted shown', () => {
    expect(stepWeaponDisplay(Show, 1, 0.005, 0.1, 0.5).transitions).toEqual([]);
    expect(stepWeaponDisplay(AnimateShow, 1, 0, 0.1, 0.5).transitions).toEqual([]);
  });

  it('puts the weapon away over the disappear duration, then hides it', () => {
    let step = stepWeaponDisplay(AnimateShow, 3, 1, 0.1, 0.25);
    expect(step.transitions).toEqual([{ state: AnimateHide, play: 'disappear' }]);
    step = stepWeaponDisplay(step.state, step.vfxTime, 1, 0.1, 0.25);
    expect(step.transitions).toEqual([]);
    step = stepWeaponDisplay(step.state, step.vfxTime, 1, 0.1, 0.25);
    expect(step.transitions).toEqual([{ state: Hide, play: undefined }]);
    expect(stepWeaponDisplay(Hide, 0, 1, 0.1, 0.25).transitions).toEqual([]);
  });

  it('goes through both in one frame when the delay is shorter than the frame', () => {
    expect(stepWeaponDisplay(Show, 0, 1, 0.1, 0.01).transitions).toEqual([
      { state: AnimateHide, play: 'disappear' },
      { state: Hide, play: undefined },
    ]);
  });

  it('shows again while being put away', () => {
    expect(stepWeaponDisplay(AnimateHide, 0.1, 0, 0.1, 0.5).transitions).toEqual([
      { state: AnimateShow, play: 'appear' },
    ]);
  });
});

// A clip whose WeaponHide is 1 before `showAt` and 0 after, and back to 1 from `hideAt`
function clip(
  showAt: number,
  hideAt = Infinity,
  identity: object = {},
): WeaponDisplayClip & {
  at(elapsed: number): WeaponDisplayClip;
} {
  const weaponHide = (played: number) => (played >= showAt && played < hideAt ? 0 : 1);
  const make = (elapsed: number): WeaponDisplayClip => ({
    clip: identity,
    elapsed,
    weaponHide,
    undriven: false,
  });
  return Object.assign(make(0), { at: make });
}

describe('WeaponDisplayTimeline', () => {
  it('settles on the clip start without a transition', () => {
    const timeline = new WeaponDisplayTimeline();
    const result = timeline.update(clip(0).at(0), 0.5);
    expect(result).toEqual({ restarted: true, events: [] });
    expect(timeline.state).toBe(Show);
    expect(timeline.driven).toBe(true);
  });

  it('fires the transitions at their frames on its clock', () => {
    const timeline = new WeaponDisplayTimeline();
    const c = clip(1, 2);
    timeline.update(c.at(0), 0.5);
    const { events } = timeline.update(c.at(3), 0.5);
    expect(events.map((e) => e.transition.state)).toEqual([AnimateShow, AnimateHide, Hide]);
    expect(events[0].at).toBeCloseTo(1, 1);
    expect(events[1].at).toBeCloseTo(2, 1);
    // The disappear time counts the transition's own frame (float sums may add one)
    const delay = events[2].at - events[1].at;
    expect(delay).toBeGreaterThanOrEqual(0.5 - WEAPON_DISPLAY_STEP - 1e-9);
    expect(delay).toBeLessThanOrEqual(0.5 + 1e-9);
  });

  it('gives the same picture stepped or in one go', () => {
    const c = clip(1, 2);
    const stepped = new WeaponDisplayTimeline();
    const once = new WeaponDisplayTimeline();
    stepped.update(c.at(0), 0.5);
    once.update(c.at(0), 0.5);
    const events: WeaponDisplayEvent[] = [];
    for (let t = 0; t <= 2.3; t += 0.037) events.push(...stepped.update(c.at(t), 0.5).events);
    events.push(...stepped.update(c.at(2.3), 0.5).events);
    expect(events).toEqual(once.update(c.at(2.3), 0.5).events);
    expect(stepped.state).toBe(AnimateHide);
  });

  it('restarts when the play is sought back', () => {
    const timeline = new WeaponDisplayTimeline();
    const c = clip(1);
    timeline.update(c.at(0), 0.5);
    timeline.update(c.at(2), 0.5);
    const back = timeline.update(c.at(0.5), 0.5);
    expect(back).toEqual({ restarted: true, events: [] });
    expect(timeline.state).toBe(Hide);
  });

  it('carries its state into the next clip', () => {
    const timeline = new WeaponDisplayTimeline();
    const first = clip(0, 1);
    timeline.update(first.at(0), 0.5);
    timeline.update(first.at(1.1), 0.5);
    expect(timeline.state).toBe(AnimateHide);
    // The next clip wants it hidden too: the disappear runs out on it
    const next = clip(Infinity, Infinity, {});
    const { restarted, events } = timeline.update(next.at(0.5), 0.5);
    expect(restarted).toBe(false);
    expect(events.map((e) => e.transition.state)).toEqual([Hide]);
  });

  it('rests where the viewer draws it while the clip does not drive WeaponHide', () => {
    const timeline = new WeaponDisplayTimeline();
    const battle: WeaponDisplayClip = {
      clip: {},
      elapsed: 0,
      weaponHide: () => undefined,
      undriven: true,
    };
    timeline.update(battle, 0.5);
    timeline.update({ ...battle, elapsed: 1 }, 0.5);
    expect(timeline.driven).toBe(false);
    expect(timeline.state).toBe(Show);
    // A Character Info clip that wants it hidden puts it away with its effect
    const { events } = timeline.update(clip(Infinity, Infinity, {}).at(0.1), 0.5);
    expect(events.map((e) => e.transition)).toEqual([{ state: AnimateHide, play: 'disappear' }]);
  });
});
