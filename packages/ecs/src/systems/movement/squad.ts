import type { Gait } from '../../components/movement/MoveIntentComponent';
import type {
  FollowSpeedRange,
  FollowSpeeds,
  FormationSlot,
} from '../../components/movement/SquadComponent';

// The squad's rules, ported from the client: the formation around the character the player
// leads (FormationManager, FormationSetting) and how each follower keeps its place in it
// (CharacterFollowGraph's follow state machine, CharacterFollowBehavior's GuardFollowState,
// AIFollowSetting). Ground positions are world x / z; lengths are in metres of the setting,
// which the caller scales to world units.

const GAIT_ORDER: readonly Gait[] = ['walk', 'run', 'sprint'];

/** Where `slot` stands around a leader at `center` facing `forward` (unit, x / z). */
export function slotPosition(
  center: readonly [number, number],
  forward: readonly [number, number],
  slot: FormationSlot,
  unit: number,
): [number, number] {
  const a = (slot.angle * Math.PI) / 180;
  const cos = Math.cos(a);
  const sin = Math.sin(a);
  const r = slot.radius * unit;
  return [
    center[0] + (forward[0] * cos + forward[1] * sin) * r,
    center[1] + (-forward[0] * sin + forward[1] * cos) * r,
  ];
}

/**
 * The angle from `forward` to `direction` toward +X (a FormationSlot's sense), in [0, 360)
 * degrees.
 */
export function slotAngle(
  forward: readonly [number, number],
  direction: readonly [number, number],
): number {
  const degrees =
    ((Math.atan2(direction[0], direction[1]) - Math.atan2(forward[0], forward[1])) * 180) / Math.PI;
  return ((degrees % 360) + 360) % 360;
}

/**
 * Pairs followers with slots in angular order around the leader (FormationManager's best-fit
 * pass): the follower first from `reference` takes the first slot, and so on. The client
 * orders clockwise in its mirrored frame; ordering both the other way round pairs them
 * alike. Returns each follower's slot index, in the order given.
 */
export function assignSlots(
  center: readonly [number, number],
  reference: readonly [number, number],
  followers: readonly (readonly [number, number])[],
  slots: readonly FormationSlot[],
): number[] {
  const byAngle = followers
    .map((at, index) => ({
      index,
      angle: slotAngle(reference, [at[0] - center[0], at[1] - center[1]]),
    }))
    .sort((a, b) => a.angle - b.angle);
  const slotOrder = slots
    .slice(0, followers.length)
    .map((slot, index) => ({ index, angle: ((slot.angle % 360) + 360) % 360 }))
    .sort((a, b) => a.angle - b.angle);
  const assigned = new Array<number>(followers.length).fill(-1);
  byAngle.forEach(({ index }, rank) => {
    if (rank < slotOrder.length) assigned[index] = slotOrder[rank].index;
  });
  return assigned;
}

/**
 * The gait a follower moving at `current` takes to a slot `distance` away (GuardFollowState
 * _SelectGait): each gait holds over its own band, so a follower does not flicker between two
 * at a boundary.
 */
export function selectFollowGait(current: Gait, distance: number, follow: FollowSpeeds): Gait {
  switch (current) {
    case 'walk':
      if (distance < follow.run.maxDistance) {
        return distance >= follow.walk.maxDistance ? 'run' : 'walk';
      }
      return 'sprint';
    case 'run':
      if (distance < follow.run.maxDistance) {
        return distance >= follow.run.minDistance ? 'run' : 'walk';
      }
      return 'sprint';
    case 'sprint':
      if (distance < follow.run.minDistance) return 'walk';
      if (distance < follow.sprint.minDistance) return 'run';
      return 'sprint';
  }
}

/** The gait's speed scale `distance` from its target (FollowSpeedRange.GetSpeedMultiplier). */
export function followSpeedMultiplier(range: FollowSpeedRange, distance: number): number {
  const past = Math.max(distance - range.minDistance, 0);
  return range.speedCurve(past / (range.maxDistance - range.minDistance));
}

export interface FollowGaitInput {
  // The follower's gait now, and the leader's that it keeps (with its cooldown)
  current: Gait;
  leaderGait: Gait;
  // Distance from the follower to its target, and whether it is within changeGaitDis of the
  // leader
  distance: number;
  nearLeader: boolean;
  // Squared distances from the leader to the target and to its own predicted position
  targetFromLeader: number;
  predictedFromLeader: number;
}

/**
 * The gait a follower asks for and its speed scale (GuardFollowState _GetFollowDesireGait):
 * by its distance to the target, never sprinting behind a walking leader nor walking behind a
 * sprinting one, and near the leader a gait slower when the target is nearer the leader than
 * where it is heading (the follower would overtake it), a gait faster otherwise.
 */
export function followGait(
  input: FollowGaitInput,
  follow: FollowSpeeds,
): { gait: Gait; speedScale: number } {
  let gait = selectFollowGait(input.current, input.distance, follow);
  if (input.leaderGait === 'walk' && gait === 'sprint') gait = 'run';
  else if (input.leaderGait === 'sprint' && gait === 'walk') gait = 'run';
  if (input.nearLeader) {
    const order = GAIT_ORDER.indexOf(gait);
    if (input.targetFromLeader < input.predictedFromLeader) {
      gait = GAIT_ORDER[Math.max(order - 1, 0)];
    } else {
      gait = GAIT_ORDER[Math.min(order + 1, GAIT_ORDER.length - 1)];
    }
  }
  return { gait, speedScale: followSpeedMultiplier(follow[gait], input.distance) };
}
