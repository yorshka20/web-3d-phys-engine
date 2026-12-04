import { Component } from '../../core/ecs/Component';

/** A place in the formation, relative to the leader: Quaternion.Euler(0, angle, 0) · forward · radius. */
export interface FormationSlot {
  // Degrees, clockwise seen from above (from the leader's forward toward its right)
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

/** The fields of the client's FormationSetting, AIFollowSetting and AIGlobalSetting this port reads. */
export interface SquadSetting {
  // The slots of the formation's scheme, the second slot onward (the first is the leader's)
  slots: readonly FormationSlot[];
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
  follow: FollowSpeeds;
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

  // Each follower's slot (an index into setting.slots), by entity id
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
