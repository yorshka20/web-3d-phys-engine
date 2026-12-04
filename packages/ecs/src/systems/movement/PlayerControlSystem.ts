import { Input3DComponent } from '../../components/interaction/Input3DComponent';
import { MoveIntentComponent } from '../../components/movement/MoveIntentComponent';
import { PlayerControlComponent } from '../../components/movement/PlayerControlComponent';
import { Transform3DComponent } from '../../components/physics/Transform3DComponent';
import { ActiveCameraTag } from '../../components/rendering/camera/ActiveCameraTag';
import { Camera3DComponent } from '../../components/rendering/camera/Camera3DComponent';
import { SystemPriorities } from '../../constants/systemPriorities';
import { System } from '../../core/ecs/System';

/**
 * The player's keys as a move intent for the entities they control (PlayerControlComponent):
 * W/S along the active camera's view over the ground, A/D across it, Shift to sprint and Alt
 * to walk, Space to jump. The keys arrive on the camera's Input3DComponent, where Input3DSystem writes them.
 */
export class PlayerControlSystem extends System {
  // Space as the last frame saw it: a jump is asked on the press, not while held
  private jumpHeld = false;

  constructor() {
    super('PlayerControlSystem', SystemPriorities.PLAYER_CONTROL, 'render');
  }

  update(): void {
    const controlled = this.world.getEntitiesWithComponents([
      PlayerControlComponent,
      MoveIntentComponent,
    ]);
    if (controlled.length === 0) return;
    const [camera] = this.world.getEntitiesWithComponents([
      ActiveCameraTag,
      Camera3DComponent,
      Transform3DComponent,
      Input3DComponent,
    ]);
    const input = camera?.tryGetComponent(Input3DComponent)?.getState();

    let x = 0;
    let z = 0;
    if (camera && input) {
      const eye = camera.getComponent<Transform3DComponent>(Transform3DComponent.componentName);
      const view = camera.getComponent<Camera3DComponent>(Camera3DComponent.componentName);
      const position = eye.getPosition();
      const target = view.getTarget();
      // The view direction over the ground, and its right
      let fx = target[0] - position[0];
      let fz = target[2] - position[2];
      const length = Math.hypot(fx, fz);
      if (length > 0) {
        fx /= length;
        fz /= length;
        const forward = Number(input.forward) - Number(input.backward);
        const right = Number(input.right) - Number(input.left);
        x = fx * forward - fz * right;
        z = fz * forward + fx * right;
        const magnitude = Math.hypot(x, z);
        if (magnitude > 0) {
          x /= magnitude;
          z /= magnitude;
        }
      }
    }
    const gait = input?.sprint ? 'sprint' : input?.walk ? 'walk' : 'run';
    const jump = Boolean(input?.up) && !this.jumpHeld;
    this.jumpHeld = Boolean(input?.up);
    for (const entity of controlled) {
      const intent = entity.getComponent<MoveIntentComponent>(MoveIntentComponent.componentName);
      intent.direction[0] = x;
      intent.direction[1] = z;
      intent.gait = gait;
      intent.jump = jump;
    }
  }
}
