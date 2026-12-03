import { Component } from '../../core/ecs/Component';

export interface EffectMeshProps {
  // Id of the effect entity (ParticleEffectComponent) the mesh renderer belongs to
  effect: string;
  // The renderer's node (index into VfxEffect.nodes)
  node: number;
  // From the renderer's node to the effect root, column-major 4x4
  nodeMatrix: ArrayLike<number>;
}

/**
 * Marks a mesh entity as one of an effect instance's mesh renderers: a regular glTF mesh entity
 * that EffectMeshSystem spawned for the effect, places on the renderer's node each frame, shows
 * and hides with the effect and removes with it.
 */
export class EffectMeshComponent extends Component {
  static componentName = 'EffectMesh';

  effect = '';
  node = 0;
  nodeMatrix = new Float32Array(16);

  constructor(props: EffectMeshProps) {
    super(EffectMeshComponent.componentName);
    this.assign(props);
  }

  private assign(props: EffectMeshProps): void {
    this.effect = props.effect;
    this.node = props.node;
    this.nodeMatrix = Float32Array.from(props.nodeMatrix);
  }

  recreate(props: EffectMeshProps): void {
    this.reset();
    this.assign(props);
  }

  reset(): void {
    super.reset();
    this.effect = '';
    this.node = 0;
    this.nodeMatrix = new Float32Array(16);
  }
}
