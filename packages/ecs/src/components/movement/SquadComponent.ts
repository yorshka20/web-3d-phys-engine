import { Component } from '../../core/ecs/Component';

/** A place in the formation, relative to the leader: `angle` about up from its forward, at `radius`. */
export interface FormationSlot {
  // Degrees from the leader's forward toward +X: its left, the way yaw turns (in the client's
  // left-handed frame its right, so a client angle comes in negated)
  angle: number;
  radius: number;
}

/**
 * The distances over which a gait follows its slot and how fast (AIFollowSetting.FollowSpeedRange):
 * the gait's speed is scaled by `speedCurve` at the distance past `minDistance`, as a share of
 * the range.
 */
export interface FollowSpeedRange {
  minDistance: number;
  maxDistance: number;
  speedCurve: (t: number) => number;
}

export interface FollowSpeeds {
  walk: FollowSpeedRange;
  run: FollowSpeedRange;
  sprint: FollowSpeedRange;
}

/** The fields of the client's FormationSetting and AIGlobalSetting this port reads. */
export interface SquadSetting {
  // The formation's slot schemes by squad size: scheme i places i + 1 followers (the
  // followers' slots; the leader's own is not among them), the last one any more
  schemes: readonly (readonly FormationSlot[])[];
  // Seconds between slot reassignments while the leader moves
  slotRefreshInterval: number;
  // A follower this close to its slot is in place; a follower this close to the leader does
  // not set off
  inPosTolerance: number;
  loosePosTolerance: number;
  // A follower this far from the leader is put on its slot
  teleportDis: number;
  // Within this of the leader a follower speeds up or slows down a gait to keep pace with
  // where the leader is heading
  changeGaitDis: number;
  // Seconds ahead the leader's position is predicted, from its mean speed over the last
  // `speedRecordTime` seconds
  predictedTime: number;
  speedRecordTime: number;
  // Seconds a follower keeps the leader's gait it last took before taking another
  gaitChangeCD: number;
}

export interface SquadProps {
  setting: SquadSetting;
  // World units per metre of the setting
  unit: number;
}

/**
 * The squad a character leads (SquadFollowSystem): the formation its followers
 * (SquadFollowerComponent naming it) keep around it, and the state the formation carries from
 * frame to frame.
 */
export class SquadComponent extends Component {
  static componentName = 'Squad';

  setting!: SquadSetting;
  unit = 1;

  // The scheme the slots were last assigned in, and each follower's slot in it, by entity id
  scheme: readonly FormationSlot[] = [];
  readonly slotOf = new Map<string, number>();
  // Seconds until the slots are reassigned; reassigned only while the leader moves
  refreshIn = 0;
  // The leader's ground speed over the last speedRecordTime seconds: [age s, speed][]
  readonly speedLog: [number, number][] = [];
  // Where the leader is predicted to be, world x / z
  readonly predicted: [number, number] = [0, 0];

  constructor(props: SquadProps) {
    super(SquadComponent.componentName);
    this.apply(props);
  }

  recreate(props: SquadProps): void {
    this.reset();
    this.apply(props);
  }

  reset(): void {
    super.reset();
    this.scheme = [];
    this.slotOf.clear();
    this.refreshIn = 0;
    this.speedLog.length = 0;
    this.predicted[0] = this.predicted[1] = 0;
  }

  private apply(props: SquadProps): void {
    this.setting = props.setting;
    this.unit = props.unit;
  }
}
