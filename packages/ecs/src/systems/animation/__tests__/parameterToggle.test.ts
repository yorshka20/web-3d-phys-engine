import { describe, expect, it } from 'vitest';
import {
  stepToggle,
  TOGGLE_STEP,
  ToggleClip,
  ToggleEvent,
  ToggleState,
  ToggleTimeline,
} from '../parameterToggle';

const { Hide, Show, AnimateHide, AnimateShow } = ToggleState;

describe('stepToggle', () => {
  it('shows from hidden with the appear effect', () => {
    const step = stepToggle(Hide, 0, 0, 0.1, 0.5, 0.01);
    expect(step.transitions).toEqual([{ state: AnimateShow, play: 'appear' }]);
    expect(step.state).toBe(AnimateShow);
  });

  it('stays shown, wanted shown', () => {
    expect(stepToggle(Show, 1, 0.005, 0.1, 0.5, 0.01).transitions).toEqual([]);
    expect(stepToggle(AnimateShow, 1, 0, 0.1, 0.5, 0.01).transitions).toEqual([]);
  });

  it('puts the weapon away over the disappear duration, then hides it', () => {
    let step = stepToggle(AnimateShow, 3, 1, 0.1, 0.25, 0.01);
    expect(step.transitions).toEqual([{ state: AnimateHide, play: 'disappear' }]);
    step = stepToggle(step.state, step.vfxTime, 1, 0.1, 0.25, 0.01);
    expect(step.transitions).toEqual([]);
    step = stepToggle(step.state, step.vfxTime, 1, 0.1, 0.25, 0.01);
    expect(step.transitions).toEqual([{ state: Hide, play: undefined }]);
    expect(stepToggle(Hide, 0, 1, 0.1, 0.25, 0.01).transitions).toEqual([]);
  });

  it('goes through both in one frame when the delay is shorter than the frame', () => {
    expect(stepToggle(Show, 0, 1, 0.1, 0.01, 0.01).transitions).toEqual([
      { state: AnimateHide, play: 'disappear' },
      { state: Hide, play: undefined },
    ]);
  });

  it('shows again while being put away', () => {
    expect(stepToggle(AnimateHide, 0.1, 0, 0.1, 0.5, 0.01).transitions).toEqual([
      { state: AnimateShow, play: 'appear' },
    ]);
  });
});

// A clip whose WeaponHide is 1 before `showAt` and 0 after, and back to 1 from `hideAt`
function clip(
  showAt: number,
  hideAt = Infinity,
  identity: object = {},
): ToggleClip & {
  at(elapsed: number): ToggleClip;
} {
  const value = (played: number) => (played >= showAt && played < hideAt ? 0 : 1);
  const make = (elapsed: number): ToggleClip => ({
    clip: identity,
    elapsed,
    value,
    undriven: false,
  });
  return Object.assign(make(0), { at: make });
}

describe('ToggleTimeline', () => {
  it('settles on the clip start without a transition', () => {
    const timeline = new ToggleTimeline();
    const result = timeline.update(clip(0).at(0), 0.5, 0.01);
    expect(result).toEqual({ restarted: true, events: [] });
    expect(timeline.state).toBe(Show);
    expect(timeline.driven).toBe(true);
  });

  it('fires the transitions at their frames on its clock', () => {
    const timeline = new ToggleTimeline();
    const c = clip(1, 2);
    timeline.update(c.at(0), 0.5, 0.01);
    const { events } = timeline.update(c.at(3), 0.5, 0.01);
    expect(events.map((e) => e.transition.state)).toEqual([AnimateShow, AnimateHide, Hide]);
    expect(events[0].at).toBeCloseTo(1, 1);
    expect(events[1].at).toBeCloseTo(2, 1);
    // The disappear time counts the transition's own frame (float sums may add one)
    const delay = events[2].at - events[1].at;
    expect(delay).toBeGreaterThanOrEqual(0.5 - TOGGLE_STEP - 1e-9);
    expect(delay).toBeLessThanOrEqual(0.5 + 1e-9);
  });

  it('gives the same picture stepped or in one go', () => {
    const c = clip(1, 2);
    const stepped = new ToggleTimeline();
    const once = new ToggleTimeline();
    stepped.update(c.at(0), 0.5, 0.01);
    once.update(c.at(0), 0.5, 0.01);
    const events: ToggleEvent[] = [];
    for (let t = 0; t <= 2.3; t += 0.037) events.push(...stepped.update(c.at(t), 0.5, 0.01).events);
    events.push(...stepped.update(c.at(2.3), 0.5, 0.01).events);
    expect(events).toEqual(once.update(c.at(2.3), 0.5, 0.01).events);
    expect(stepped.state).toBe(AnimateHide);
  });

  it('restarts when the play is sought back', () => {
    const timeline = new ToggleTimeline();
    const c = clip(1);
    timeline.update(c.at(0), 0.5, 0.01);
    timeline.update(c.at(2), 0.5, 0.01);
    const back = timeline.update(c.at(0.5), 0.5, 0.01);
    expect(back).toEqual({ restarted: true, events: [] });
    expect(timeline.state).toBe(Hide);
  });

  it('carries its state into the next clip', () => {
    const timeline = new ToggleTimeline();
    const first = clip(0, 1);
    timeline.update(first.at(0), 0.5, 0.01);
    timeline.update(first.at(1.1), 0.5, 0.01);
    expect(timeline.state).toBe(AnimateHide);
    // The next clip wants it hidden too: the disappear runs out on it
    const next = clip(Infinity, Infinity, {});
    const { restarted, events } = timeline.update(next.at(0.5), 0.5, 0.01);
    expect(restarted).toBe(false);
    expect(events.map((e) => e.transition.state)).toEqual([Hide]);
  });

  it('rests where the viewer draws it while the clip does not drive WeaponHide', () => {
    const timeline = new ToggleTimeline();
    const battle: ToggleClip = {
      clip: {},
      elapsed: 0,
      value: () => undefined,
      undriven: true,
    };
    timeline.update(battle, 0.5, 0.01);
    timeline.update({ ...battle, elapsed: 1 }, 0.5, 0.01);
    expect(timeline.driven).toBe(false);
    expect(timeline.state).toBe(Show);
    // A Character Info clip that wants it hidden puts it away with its effect
    const { events } = timeline.update(clip(Infinity, Infinity, {}).at(0.1), 0.5, 0.01);
    expect(events.map((e) => e.transition)).toEqual([{ state: AnimateHide, play: 'disappear' }]);
  });
});
