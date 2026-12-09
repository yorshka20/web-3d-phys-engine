import { mat4, quat, vec3, type ReadonlyVec3 } from 'gl-matrix';
import { createCameraPose } from '@animation/camera/pose';
import { Transform3DComponent } from '../../components/physics/Transform3DComponent';
import { ActiveCameraTag } from '../../components/rendering/camera/ActiveCameraTag';
import { Camera3DComponent } from '../../components/rendering/camera/Camera3DComponent';
import { RootFrameComponent } from '../../components/rendering/RootFrameComponent';
import { SequenceComponent } from '../../components/rendering/SequenceComponent';
import { SystemPriorities } from '../../constants/systemPriorities';
import type { Entity } from '../../core/ecs/Entity';
import { System } from '../../core/ecs/System';

const FORWARD: ReadonlyVec3 = [0, 0, 1];
const UP: ReadonlyVec3 = [0, 1, 0];

/**
 * A timeline's camera track (SequenceComponent with `camera` on) takes the active camera's view
 * while one of its camera items runs, and gives it back — lens and up as they were — in a gap
 * or once the component lets go. The track is authored on the stage the character's motion is
 * placed on: its home (RootFrameComponent), else the entity's transform.
 *
 * Runs after the camera controllers have placed the camera this frame, over their pose; the
 * controller's own state is untouched, so the view it gets back is the one it kept.
 */
export class SequenceCameraSystem extends System {
  // What the track changed on a camera entity, by its id
  private readonly takeOvers = new Map<string, { fov: number }>();
  private readonly pose = createCameraPose();
  private readonly stage = mat4.create();
  private readonly turn = quat.create();
  private readonly vector = vec3.create();

  constructor() {
    super('SequenceCameraSystem', SystemPriorities.SKILL_CAMERA, 'render');
  }

  update(): void {
    const host = this.world.getEntitiesWithComponents([SequenceComponent]).find((entity) => {
      const sequence = entity.getComponent<SequenceComponent>(SequenceComponent.componentName);
      return sequence.camera && sequence.run?.camera(this.pose);
    });
    for (const entity of this.world.getEntitiesWithComponents([
      Camera3DComponent,
      Transform3DComponent,
      ActiveCameraTag,
    ])) {
      const camera = entity.getComponent<Camera3DComponent>(Camera3DComponent.componentName);
      const held = this.takeOvers.get(entity.id);
      if (!host) {
        if (held) this.giveBack(entity.id, camera, held.fov);
        continue;
      }
      if (!held) this.takeOvers.set(entity.id, { fov: camera.fov });
      this.place(host, entity, camera);
    }
  }

  private place(host: Entity, entity: Entity, camera: Camera3DComponent): void {
    const home = host.tryGetComponent(RootFrameComponent)?.home;
    if (home) {
      mat4.fromRotationTranslationScale(this.stage, home.rotation, home.position, home.scale);
    } else {
      const transform = host.tryGetComponent(Transform3DComponent);
      if (!transform) return;
      transform.getWorldMatrix(this.stage);
    }
    const { position, rotation, fov } = this.pose;
    vec3.transformMat4(position, position, this.stage);
    mat4.getRotation(this.turn, this.stage);
    quat.normalize(this.turn, this.turn);
    quat.multiply(rotation, this.turn, rotation);
    const transform = entity.getComponent<Transform3DComponent>(Transform3DComponent.componentName);
    transform.setPosition([position[0], position[1], position[2]]);
    vec3.transformQuat(this.vector, FORWARD, rotation);
    camera.setTarget([
      position[0] + this.vector[0],
      position[1] + this.vector[1],
      position[2] + this.vector[2],
    ]);
    vec3.transformQuat(this.vector, UP, rotation);
    camera.setUp([this.vector[0], this.vector[1], this.vector[2]]);
    camera.fov = fov;
  }

  private giveBack(id: string, camera: Camera3DComponent, fov: number): void {
    camera.fov = fov;
    camera.setUp([UP[0], UP[1], UP[2]]);
    this.takeOvers.delete(id);
  }
}
