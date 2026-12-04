import type { VfxSkin } from '@renderer/assets/vfx/types';
import { Component } from '../../core/ecs/Component';

export interface EffectMeshProps {
  // Id of the effect entity (ParticleEffectComponent) the mesh renderer belongs to
  effect: string;
  // The renderer's node (index into VfxEffect.nodes)
  node: number;
  // From the renderer's node to the effect root, column-major 4x4
  nodeMatrix: ArrayLike<number>;
  // A skinned renderer's bones and bind poses
  skin?: VfxSkin;
  // The renderer enabled at rest (VfxMeshRenderer.enabled); a clip may switch it
  enabled?: boolean;
}

/**
 * Marks a mesh entity as one of an effect instance's mesh renderers: a regular glTF mesh entity
 * that EffectMeshSystem spawned for the effect, places on the renderer's node each frame, shows
 * and hides with the effect and removes with it. A skinned renderer stands at the effect root
 * and its bones place the vertices: `palette` is bone-to-root x bind pose per bone, the joint
 * palette its draw is skinned with.
 */
export class EffectMeshComponent extends Component {
  static componentName = 'EffectMesh';

  effect = '';
  node = 0;
  nodeMatrix = new Float32Array(16);
  // A skinned renderer's bones, their bind poses and its joint palette
  bones: readonly number[] = [];
  bindPoses: Float32Array | undefined = undefined;
  palette: Float32Array | undefined = undefined;
  restEnabled = true;

  constructor(props: EffectMeshProps) {
    super(EffectMeshComponent.componentName);
    this.assign(props);
  }

  private assign(props: EffectMeshProps): void {
    this.effect = props.effect;
    this.node = props.node;
    this.nodeMatrix = Float32Array.from(props.nodeMatrix);
    this.bones = props.skin?.bones ?? [];
    this.bindPoses = props.skin ? Float32Array.from(props.skin.bindPoses) : undefined;
    this.palette = props.skin ? new Float32Array(props.skin.bones.length * 16) : undefined;
    this.restEnabled = props.enabled ?? true;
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
    this.bones = [];
    this.bindPoses = undefined;
    this.palette = undefined;
    this.restEnabled = true;
  }
}
