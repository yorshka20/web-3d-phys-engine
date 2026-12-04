import { Component } from '../../core/ecs/Component';

export interface VisibilityParentComponentProps {
  // Id of the entity this one is drawn with
  parent: string;
}

/**
 * Draws an entity only while another one is drawn: an effect with the character that fired it,
 * a weapon's glow with the weapon, an effect's mesh renderers with the effect. The entity's own
 * switch (WebGPU3DRenderComponent / ParticleRenderComponent `visible`) still applies; the
 * extraction ANDs it with the parent's, up the chain (isDrawn), so nothing copies a parent's
 * visibility into its children frame by frame.
 */
export class VisibilityParentComponent extends Component {
  static componentName = 'VisibilityParent';

  parent: string;

  constructor(props: VisibilityParentComponentProps) {
    super(VisibilityParentComponent.componentName);
    this.parent = props.parent;
  }

  recreate(props: VisibilityParentComponentProps): void {
    this.reset();
    this.parent = props.parent;
  }

  reset(): void {
    super.reset();
    this.parent = '';
  }
}
