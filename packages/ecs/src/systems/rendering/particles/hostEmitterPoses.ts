import { ClipPoseSampler, clipTimeAt } from '@renderer/assets/clipPose';
import type { GLTFModel } from '@renderer/assets/GltfModel';
import { mat4, type ReadonlyMat4 } from 'gl-matrix';
import type { EffectEmitter } from '../../../components/rendering/ParticleEffectComponent';
import { placeOnSocket } from '../../animation/socketPlacement';
import type { EmitterPoses } from './ParticleEffectSimulation';

/**
 * EmitterPoses of an effect carried by an animated host (ParticleEffectComponent.emitter):
 * the root at an effect time is placed on the carrying node at the clip time the host played
 * then, evaluated from the clip. The host's own world transform is taken as it stands now.
 */
export class HostEmitterPoses implements EmitterPoses {
  private readonly sampler = new ClipPoseSampler();
  private readonly node = mat4.create();
  private readonly placed = mat4.create();
  private readonly hostWorld = mat4.create();
  private model: GLTFModel | undefined;
  private emitter: EffectEmitter | undefined;

  /**
   * Points the source at one effect for this frame. False when the emitter's clips are not all
   * on the model, which then cannot say where the root was.
   */
  bind(emitter: EffectEmitter, model: GLTFModel, hostWorld: ReadonlyMat4): boolean {
    const animations = model.animations ?? [];
    if (emitter.segments.length === 0) return false;
    if (emitter.segments.some((segment) => !animations[segment.clip])) return false;
    this.emitter = emitter;
    this.model = model;
    mat4.copy(this.hostWorld, hostWorld);
    return true;
  }

  rootAt(time: number, out: mat4): void {
    const { segments, node, local, follow } = this.emitter!;
    const model = this.model!;
    let segment = segments[0];
    for (const next of segments) {
      if (next.from > time) break;
      segment = next;
    }
    const clip = model.animations![segment.clip];
    const clipTime = clipTimeAt(
      clip,
      (segment.played + (time - segment.from)) * segment.speed,
      segment.loop,
    );
    this.sampler.nodeMatrix(model, clip, clipTime, node, this.node);
    placeOnSocket(this.placed, this.node, local, follow);
    mat4.multiply(out, this.hostWorld, this.placed);
  }
}
