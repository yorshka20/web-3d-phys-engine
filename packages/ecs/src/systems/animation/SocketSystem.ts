import { Transform3DComponent } from '../../components/physics/Transform3DComponent';
import { SkeletonComponent } from '../../components/rendering/SkeletonComponent';
import { SocketComponent } from '../../components/rendering/SocketComponent';
import { SystemPriorities } from '@ecs/constants/systemPriorities';
import { System } from '@ecs/core/ecs/System';
import { mat4 } from 'gl-matrix';
import { placeOnSocket } from './socketPlacement';

/**
 * Places every socketed entity on its host's posed node: parentMatrix = host world x node
 * world (model space, SkeletonPoseSystem's output this frame) x the socket's local transform,
 * followed as the socket says (placeOnSocket). Runs after SkeletonPoseSystem and before extraction, so a carried weapon is drawn with the
 * pose its hand is drawn with.
 */
export class SocketSystem extends System {
  constructor() {
    super('SocketSystem', SystemPriorities.ANIMATION_DRIVEN, 'render');
  }

  private readonly placed = mat4.create();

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
      const hostTransform = host?.hasComponent(Transform3DComponent.componentName)
        ? host.getComponent<Transform3DComponent>(Transform3DComponent.componentName)
        : undefined;
      const pose = host?.hasComponent(SkeletonComponent.componentName)
        ? host.getComponent<SkeletonComponent>(SkeletonComponent.componentName).worldMatrices
        : undefined;
      // The host's first pose is composed on its first animation tick
      if (!hostTransform || !pose) continue;
      const parent = (transform.parentMatrix ??= new Float32Array(16)) as unknown as mat4;
      placeOnSocket(
        this.placed,
        pose.subarray(socket.node * 16, socket.node * 16 + 16),
        socket.local,
        socket.follow,
      );
      mat4.multiply(parent, hostTransform.getWorldMatrix() as unknown as mat4, this.placed);
    }
  }
}
