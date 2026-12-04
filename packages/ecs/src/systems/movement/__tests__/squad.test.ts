import { describe, expect, it } from 'vitest';
import type { FollowSpeeds } from '../../../components/movement/SquadComponent';
import {
  assignSlots,
  clockwiseAngle,
  followGait,
  followSpeedMultiplier,
  selectFollowGait,
  slotPosition,
} from '../squad';

const FOLLOW: FollowSpeeds = {
  walk: { minDistance: 0, maxDistance: 2, speedCurve: () => 1 },
  run: { minDistance: 1.5, maxDistance: 6, speedCurve: (t) => 1 + t },
  sprint: { minDistance: 6, maxDistance: 12, speedCurve: () => 1 },
};

describe('squad formation', () => {
  it('places a slot by its clockwise angle from the leader’s forward', () => {
    // Facing +Z, 90° clockwise seen from above is +X; 180° is straight behind
    expect(slotPosition([1, 1], [0, 1], { angle: 90, radius: 2 }, 1)).toEqual([
      expect.closeTo(3, 6),
      expect.closeTo(1, 6),
    ]);
    expect(slotPosition([0, 0], [1, 0], { angle: 180, radius: 1 }, 3)).toEqual([
      expect.closeTo(-3, 6),
      expect.closeTo(0, 6),
    ]);
  });

  it('measures angles clockwise in [0, 360)', () => {
    expect(clockwiseAngle([0, 1], [1, 0])).toBeCloseTo(90, 6);
    expect(clockwiseAngle([0, 1], [-1, 0])).toBeCloseTo(270, 6);
    expect(clockwiseAngle([1, 0], [0, 1])).toBeCloseTo(270, 6);
  });

  it('pairs followers with slots in clockwise order, so their paths do not cross', () => {
    const slots = [
      { angle: -140, radius: 2 }, // 220°: behind on the left
      { angle: 140, radius: 2 }, // behind on the right
    ];
    // Facing +Z: the follower on the right (+X) takes the right slot
    expect(
      assignSlots(
        [0, 0],
        [0, 1],
        [
          [-1, -1],
          [1, -1],
        ],
        slots,
      ),
    ).toEqual([0, 1]);
    expect(
      assignSlots(
        [0, 0],
        [0, 1],
        [
          [1, -1],
          [-1, -1],
        ],
        slots,
      ),
    ).toEqual([1, 0]);
    // More followers than slots: the last one clockwise has none
    expect(
      assignSlots(
        [0, 0],
        [0, 1],
        [
          [1, 0],
          [0, -1],
          [-1, 0],
        ],
        slots,
      ),
    ).toEqual([1, 0, -1]);
  });
});

describe('follow gait', () => {
  it('holds each gait over its own band', () => {
    expect(selectFollowGait('walk', 1.9, FOLLOW)).toBe('walk');
    expect(selectFollowGait('walk', 2, FOLLOW)).toBe('run');
    expect(selectFollowGait('run', 1.6, FOLLOW)).toBe('run');
    expect(selectFollowGait('run', 1.4, FOLLOW)).toBe('walk');
    expect(selectFollowGait('run', 6, FOLLOW)).toBe('sprint');
    expect(selectFollowGait('sprint', 5, FOLLOW)).toBe('run');
    expect(selectFollowGait('sprint', 1, FOLLOW)).toBe('walk');
  });

  it('scales the speed by the curve over the band', () => {
    expect(followSpeedMultiplier(FOLLOW.run, 3.75)).toBeCloseTo(1.5, 6);
    expect(followSpeedMultiplier(FOLLOW.run, 0)).toBeCloseTo(1, 6);
  });

  const input = {
    current: 'run' as const,
    leaderGait: 'run' as const,
    distance: 3,
    nearLeader: false,
    targetFromLeader: 0,
    predictedFromLeader: 0,
  };

  it('keeps to the leader’s pace: no sprint behind a walk, no walk behind a sprint', () => {
    expect(followGait({ ...input, distance: 8, leaderGait: 'walk' }, FOLLOW).gait).toBe('run');
    expect(followGait({ ...input, distance: 1, leaderGait: 'sprint' }, FOLLOW).gait).toBe('run');
  });

  it('near the leader, slows down when the target is short of where it heads, else speeds up', () => {
    const near = { ...input, nearLeader: true };
    expect(followGait({ ...near, targetFromLeader: 1, predictedFromLeader: 4 }, FOLLOW).gait).toBe(
      'walk',
    );
    expect(followGait({ ...near, targetFromLeader: 9, predictedFromLeader: 4 }, FOLLOW).gait).toBe(
      'sprint',
    );
  });
});
