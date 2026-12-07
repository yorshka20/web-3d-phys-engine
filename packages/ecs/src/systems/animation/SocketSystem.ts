import { Transform3DComponent } from '../../components/physics/Transform3DComponent';
import { AnimGraphComponent } from '../../components/rendering/AnimGraphComponent';
import { SkeletonComponent } from '../../components/rendering/SkeletonComponent';
import { SocketComponent } from '../../components/rendering/SocketComponent';
import { SystemPriorities } from '@ecs/constants/systemPriorities';
import { System } from '@ecs/core/ecs/System';
import { clipTagged } from '@animation/clip/tags';
import { mat4, type ReadonlyMat4 } from 'gl-matrix';
import { placeOnSocket } from './socketPlacement';

const IDENTITY = mat4.create();

/**
 * Places every socketed entity on its host's posed node: parentMatrix = host world x node
 * world (model space, SkeletonPoseSystem's output this frame; identity for a socket on the
 * host's model origin) x the socket's local transform,
 * followed as the socket says (placeOnSocket). A socket with clip alternatives (byClip) takes
 * the first whose tags the host's playing clip carries. Runs after SkeletonPoseSystem and before extraction, so a carried weapon is drawn with the
 * pose its hand is drawn with.
 */
export class SocketSystem extends System {
  constructor() {
    super('SocketSystem', SystemPriorities.SOCKETS, 'render');
  }

  private readonly placed = mat4.create();
  private readonly hostWorld = mat4.create();

  update(): void {
    for (const entity of this.world.getEntitiesWithComponents([
      SocketComponent,
      Transform3DComponent,
    ])) {
      const socket = entity.getComponent<SocketComponent>(SocketComponent.componentName);
      const transform = entity.getComponent<Transform3DComponent>(
        Transform3DComponent.componentName,
      );
      const host = this.world.getEntityById(socket.host);
      const hostTransform = host?.tryGetComponent(Transform3DComponent);
      if (!hostTransform) continue;
      const clip = socket.byClip.length
        ? host?.tryGetComponent(AnimGraphComponent)?.current?.clip
        : undefined;
      const alternative = clip && socket.byClip.find((entry) => clipTagged(clip, entry.tags));
      const at = alternative ?? socket;
      let node: ReadonlyMat4 = IDENTITY;
      if (at.node !== undefined) {
        const pose = host?.tryGetComponent(SkeletonComponent)?.worldMatrices;
        // The host's first pose is composed on its first animation tick
        if (!pose) continue;
        node = pose.subarray(at.node * 16, at.node * 16 + 16);
      }
      const parent = (transform.parentMatrix ??= new Float32Array(16));
      placeOnSocket(this.placed, node, at.local, socket.follow);
      mat4.multiply(parent, hostTransform.getWorldMatrix(this.hostWorld), this.placed);
    }
  }
}
