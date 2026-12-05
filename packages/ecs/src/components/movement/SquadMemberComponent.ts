import { Component } from '../../core/ecs/Component';
import type { MovementTuning } from './CharacterMovementComponent';
import type { FollowSpeeds } from './SquadComponent';

/** How a squad member moves in each of the two roles it can take. */
export interface SquadRoles {
  // As the squad's leader: the character the player moves
  lead: MovementTuning;
  // As a follower of the leader, and how fast it keeps up by its distance
  follow: MovementTuning;
  speeds: FollowSpeeds;
}

/**
 * A character of a squad that can lead it or follow its leader (switchSquadLeader hands the
 * lead between members): which of the two it is now is said by its SquadComponent or
 * SquadFollowerComponent.
 */
export class SquadMemberComponent extends Component {
  static componentName = 'SquadMember';

  roles!: SquadRoles;

  constructor(props: SquadRoles) {
    super(SquadMemberComponent.componentName);
    this.roles = props;
  }

  recreate(props: SquadRoles): void {
    this.reset();
    this.roles = props;
  }
}
