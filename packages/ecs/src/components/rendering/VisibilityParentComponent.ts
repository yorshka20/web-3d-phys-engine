import { Component } from '../../core/ecs/Component';
import type { EntityOwnerLink } from '../../core/ecs/types';

export interface VisibilityParentComponentProps {
  // Id of the entity this one is drawn with
  parent: string;
  // The parent's part it hangs on (a ParameterVisibilityComponent binding): drawn only while
  // that part is
  part?: number;
}

/**
 * Draws an entity only while another one is drawn: an effect with the character that fired it,
 * a weapon's glow with the weapon, an effect's mesh renderers with the effect. The entity's own
 * switch (MeshRenderComponent / ParticleRenderComponent `visible`) still applies; the
 * extraction ANDs it with the parent's, up the chain (isDrawn), so nothing copies a parent's
 * visibility into its children frame by frame. The entity belongs to its parent: removing the
 * parent removes it.
 */
export class VisibilityParentComponent extends Component implements EntityOwnerLink {
  static componentName = 'VisibilityParent';

  parent: string;
  part: number | undefined;

  constructor(props: VisibilityParentComponentProps) {
    super(VisibilityParentComponent.componentName);
    this.parent = props.parent;
    this.part = props.part;
  }

  get ownerEntityId(): string {
    return this.parent;
  }

  recreate(props: VisibilityParentComponentProps): void {
    this.reset();
    this.parent = props.parent;
    this.part = props.part;
  }

  reset(): void {
    super.reset();
    this.parent = '';
    this.part = undefined;
  }
}
