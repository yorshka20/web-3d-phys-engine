import { Component } from '../../core/ecs/Component';
import type { Gait } from './MoveIntentComponent';

export interface SquadFollowerProps {
  // The entity id of the squad's leader (its SquadComponent)
  leader: string;
}

/**
 * A character that follows its squad's leader (SquadFollowSystem writes its
 * MoveIntentComponent): it stands until the leader gets away, then goes to its slot in the
 * formation and stands again once there.
 */
export class SquadFollowerComponent extends Component {
  static componentName = 'SquadFollower';

  leader = '';
  following = false;
  // The leader's gait the follower keeps pace with, and the seconds before it takes another
  leaderGait: Gait | undefined = undefined;
  gaitCooldown = 0;

  constructor(props: SquadFollowerProps) {
    super(SquadFollowerComponent.componentName);
    this.leader = props.leader;
  }

  recreate(props: SquadFollowerProps): void {
    this.reset();
    this.leader = props.leader;
  }

  reset(): void {
    super.reset();
    this.leader = '';
    this.following = false;
    this.leaderGait = undefined;
    this.gaitCooldown = 0;
  }
}
