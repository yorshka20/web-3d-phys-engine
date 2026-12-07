import { Component } from '../../core/ecs/Component';

export interface PoseSourceComponentProps {
  // Id of the entity whose skeleton poses this one
  source: string;
}

/**
 * Poses the entity's skeleton from another entity's: a model of the same rig in another costume
 * (the model a combat mode draws a character with) moving with the character's animation.
 * SkeletonPoseSystem gives each node the motion the source's node of the same name makes from
 * its rest, applied on the node's own rest — where the two rests agree, the source's pose
 * itself. A node the source lacks stays as the entity's own animation left it.
 */
export class PoseSourceComponent extends Component {
  static componentName = 'PoseSource';

  source: string;

  constructor(props: PoseSourceComponentProps) {
    super(PoseSourceComponent.componentName);
    this.source = props.source;
  }

  recreate(props: PoseSourceComponentProps): void {
    this.reset();
    this.source = props.source;
  }

  reset(): void {
    super.reset();
    this.source = '';
  }
}
