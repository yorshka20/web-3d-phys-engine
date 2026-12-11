import { mat4, quat, vec3 } from 'gl-matrix';
import { distanceDecay, envelopeAt, impulseLength, sampleImpulse } from '@animation/camera/impulse';
import { Transform3DComponent } from '../../components/physics/Transform3DComponent';
import { ActiveCameraTag } from '../../components/rendering/camera/ActiveCameraTag';
import { Camera3DComponent } from '../../components/rendering/camera/Camera3DComponent';
import { CameraShakeComponent } from '../../components/rendering/camera/CameraShakeComponent';
import { SystemPriorities } from '../../constants/systemPriorities';
import { System } from '../../core/ecs/System';

/**
 * Plays the shakes a camera is under (CameraShakeComponent) on its view: each one's signal at
 * its age, scaled by its envelope and by how far the camera is from where it was set off, all
 * summed in the camera's own frame (Cinemachine's impulse listener, in camera space) into
 * `Camera3DComponent.shake`. The camera's pose is untouched, so the controllers never see the
 * shake and it never accumulates; a shake that has run its length is dropped.
 */
export class CameraShakeSystem extends System {
  private readonly position = vec3.create();
  private readonly rotation = quat.create();
  private readonly sumPosition = vec3.create();
  private readonly sumRotation = quat.create();
  private readonly cameraPoint = vec3.create();

  constructor() {
    // Runs while time is stopped, so a held shake stays on the view it holds
    super('CameraShakeSystem', SystemPriorities.CAMERA_SHAKE, 'render', { clock: 'presentation' });
  }

  update(frameTime: number): void {
    const deltaTime = this.world.simulationStep(frameTime);
    for (const entity of this.world.getEntitiesWithComponents([
      Camera3DComponent,
      Transform3DComponent,
      ActiveCameraTag,
    ])) {
      const camera = entity.getComponent<Camera3DComponent>(Camera3DComponent.componentName);
      const shakes = entity.tryGetComponent(CameraShakeComponent);
      if (!shakes || shakes.running.length === 0) {
        mat4.identity(camera.shake);
        continue;
      }
      const transform = entity.getComponent<Transform3DComponent>(
        Transform3DComponent.componentName,
      );
      vec3.copy(this.cameraPoint, transform.getPosition());
      vec3.zero(this.sumPosition);
      quat.identity(this.sumRotation);
      shakes.running = shakes.running.filter((running) => {
        running.age += deltaTime;
        if (running.age > impulseLength(running.impulse)) return false;
        const strength =
          envelopeAt(running.impulse.envelope, running.age) *
          (running.origin
            ? distanceDecay(running.impulse, vec3.distance(running.origin, this.cameraPoint))
            : 1);
        if (
          sampleImpulse(
            running.impulse,
            running.age,
            running.start,
            strength,
            this.position,
            this.rotation,
          )
        ) {
          vec3.add(this.sumPosition, this.sumPosition, this.position);
          quat.multiply(this.sumRotation, this.sumRotation, this.rotation);
        }
        return true;
      });
      // The signal's frame is Unity's camera space (left-handed, +z forward); the engine's
      // camera looks along -z with the same right and up, a reflection through z
      const [x, y, z] = this.sumPosition;
      const [qx, qy, qz, qw] = this.sumRotation;
      mat4.fromRotationTranslation(camera.shake, [-qx, -qy, qz, qw], [x, y, -z]);
    }
  }
}
