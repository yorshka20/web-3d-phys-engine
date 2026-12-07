// A skill's timeline as it plays: the cooked timeline runs on frames, but a JumpToAction moves it
// on from another frame, so a skill holding variants (sweetpie's combo skill: three sections, the
// one played chosen by the target's distance, each jumping to the shared tail at its end) does
// not play straight through. Every consumer (montage parts, effects, spawns, cameras) reads
// actions by the time the cast has played, so the jumps are resolved here once, into a timeline
// that plays straight: the sections played, back to back, the rest dropped.
//
// A jump with conditions, or inside a branch, depends on state the viewer does not have (the
// target's distance, buffs, HP); it is not taken, which plays the variant the timeline reaches
// when none of them is (the first section).
import type { HGRPSkill, HGRPTimelineAction } from '../formats/battle';

// A run of frames the timeline plays, [from, to), starting at `at` frames into the cast
interface Section {
  from: number;
  to: number;
  at: number;
}

function sectionsOf(skill: HGRPSkill): Section[] {
  const jumps = skill.actions
    .filter((action) => action.kind === 'jump' && action.conditions.length === 0)
    .sort((a, b) => a.start - b.start) as Extract<HGRPTimelineAction, { kind: 'jump' }>[];
  const sections: Section[] = [];
  let from = 0;
  let at = 0;
  for (;;) {
    const jump = jumps.find((candidate) => candidate.start >= from);
    // A jump back would loop for ever; the cast is cut there, as a timeline that ends would be
    if (!jump || jump.dest <= jump.start) {
      sections.push({ from, to: jump ? jump.start : skill.durationFrame, at });
      return sections;
    }
    sections.push({ from, to: jump.start, at });
    at += jump.start - from;
    from = jump.dest;
  }
}

// `frame` of the cooked timeline in the played one; undefined where it is not played
function playedFrame(sections: Section[], frame: number): number | undefined {
  const section = sections.find(({ from, to }) => frame >= from && frame < to);
  return section && frame - section.from + section.at;
}

function retime(actions: HGRPTimelineAction[], sections: Section[]): HGRPTimelineAction[] {
  return actions.flatMap((action): HGRPTimelineAction[] => {
    if (action.kind === 'jump') return [];
    const start = playedFrame(sections, action.start);
    if (start === undefined) return [];
    const section = sections.find(({ from, to }) => action.start >= from && action.start < to)!;
    // The timeline leaving the section ends what is still running there
    const end = Math.min(action.end, section.to) - section.from + section.at;
    if (action.kind === 'branch') {
      return [
        {
          ...action,
          start,
          end,
          then: retime(action.then, sections),
          else: retime(action.else, sections),
        },
      ];
    }
    return [{ ...action, start, end }];
  });
}

/** `skill` with its jumps resolved into a timeline that plays straight through. */
export function playedHGRPSkill(skill: HGRPSkill): HGRPSkill {
  if (!skill.actions.some((action) => action.kind === 'jump')) return skill;
  const sections = sectionsOf(skill);
  const last = sections[sections.length - 1];
  const durationFrame = last.at + last.to - last.from;
  return {
    ...skill,
    durationFrame,
    exclusiveFrame: reachedFrame(sections, skill.exclusiveFrame, durationFrame),
    actions: retime(skill.actions, sections),
  };
}

// Where the played timeline reaches `frame` of the cooked one. The exclusive frame is a frame
// of the cooked timeline like an action's, not a count of frames played: ardelia's skill holds
// two copies of its timeline, 0–189 and 189–378, a jump plays the second, and its exclusive
// frame 239 falls where the second copy repeats the first's interruption point (52). A frame
// in a stretch a jump passes over is reached where the timeline goes on past it, and one past
// the last section at the timeline's end.
function reachedFrame(sections: Section[], frame: number, end: number): number {
  const played = playedFrame(sections, frame);
  if (played !== undefined) return played;
  const after = sections.find(({ from }) => from > frame);
  return after ? after.at : end;
}
