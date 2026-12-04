import { Transform3DComponent } from '../../components/physics/Transform3DComponent';
import { ParticleEffectComponent } from '../../components/rendering/ParticleEffectComponent';
import { ParticleRenderComponent } from '../../components/rendering/ParticleRenderComponent';
import { SkeletonComponent } from '../../components/rendering/SkeletonComponent';
import { ActiveCameraTag } from '../../components/rendering/camera/ActiveCameraTag';
import { Camera3DComponent } from '../../components/rendering/camera/Camera3DComponent';
import { SystemPriorities } from '../../constants/systemPriorities';
import { Entity } from '../../core/ecs/Entity';
import { System } from '../../core/ecs/System';
import { mat4, vec3 } from 'gl-matrix';
import { resolveGLTFModel } from '../animation/skeletonModel';
import { freeClockTime } from './freeClock';
import { HostEmitterPoses } from './particles/hostEmitterPoses';
import { ParticleEffectSimulation } from './particles/ParticleEffectSimulation';

/**
 * Simulates every particle effect and hands its batches to the renderer. Runs after the pose
 * (SkeletonPoseSystem) and the sockets (SocketSystem) have placed the frame's transforms, so a
 * socketed effect emits from where its node is drawn, and before WebGPURenderSystem gathers
 * the ParticleRenderComponent batches.
 */
export class ParticleSimulationSystem extends System {
  private readonly camera = vec3.create();
  private readonly identity = mat4.create();
  private readonly poses = new HostEmitterPoses();

  constructor() {
    super('ParticleSimulationSystem', SystemPriorities.PARTICLES, 'render');
  }

  update(deltaTime: number): void {
    const effects = this.world.getEntitiesWithComponents([
      ParticleEffectComponent,
      ParticleRenderComponent,
    ]);
    if (effects.length === 0) return;
    const camera = this.cameraPosition();
    const done: Entity[] = [];

    for (const entity of effects) {
      const fx = entity.getComponent<ParticleEffectComponent>(
        ParticleEffectComponent.componentName,
      );
      const render = entity.getComponent<ParticleRenderComponent>(
        ParticleRenderComponent.componentName,
      );
      if (!fx.simulation) {
        fx.simulation = new ParticleEffectSimulation(fx.effect, fx.resources, entity.id);
      }
      render.batches = fx.simulation.batches;

      let target: number;
      if (fx.clock.kind === 'free') {
        fx.elapsed = freeClockTime(fx.clock.paused, fx.elapsed, deltaTime);
        target = fx.elapsed;
      } else {
        const host = this.world.getEntityById(fx.clock.host);
        const skeleton = host?.hasComponent(SkeletonComponent.componentName)
          ? host.getComponent<SkeletonComponent>(SkeletonComponent.componentName)
          : undefined;
        // Without its host the effect holds where it is
        target = skeleton ? skeleton.elapsed - fx.startTime : fx.simulation.time;
      }

      const root = entity.hasComponent(Transform3DComponent.componentName)
        ? (entity
            .getComponent<Transform3DComponent>(Transform3DComponent.componentName)
            .getWorldMatrix() as mat4)
        : this.identity;
      fx.simulation.advance(target, root, fx.stopEmittingAt, this.emitterPoses(fx));
      fx.simulation.write(camera);
      fx.finished = fx.simulation.finished(fx.stopEmittingAt);
      if (fx.finished && fx.removeWhenFinished) done.push(entity);
    }
    for (const entity of done) this.world.removeEntity(entity);
  }

  // The emitter's past, when the effect rides an animated host that can tell it
  private emitterPoses(fx: ParticleEffectComponent): HostEmitterPoses | undefined {
    const emitter = fx.emitter;
    if (!emitter) return undefined;
    const host = this.world.getEntityById(emitter.host);
    const model = host && resolveGLTFModel(host);
    if (!host || !model) return undefined;
    const world = host.hasComponent(Transform3DComponent.componentName)
      ? host.getComponent<Transform3DComponent>(Transform3DComponent.componentName).getWorldMatrix()
      : this.identity;
    return this.poses.bind(emitter, model, world) ? this.poses : undefined;
  }

  private cameraPosition(): vec3 | undefined {
    const [camera] = this.world.getEntitiesWithComponents([
      Camera3DComponent,
      ActiveCameraTag,
      Transform3DComponent,
    ]);
    if (!camera) return undefined;
    const position = camera
      .getComponent<Transform3DComponent>(Transform3DComponent.componentName)
      .getPosition();
    return vec3.set(this.camera, position[0], position[1], position[2]);
  }
}
