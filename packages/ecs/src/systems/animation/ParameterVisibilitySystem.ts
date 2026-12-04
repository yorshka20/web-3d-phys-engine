import { AnimatorStateComponent } from '../../components/rendering/AnimatorStateComponent';
import { AnimCurvesComponent } from '../../components/rendering/AnimCurvesComponent';
import { ParameterVisibilityComponent } from '../../components/rendering/ParameterVisibilityComponent';
import { SkeletonComponent } from '../../components/rendering/SkeletonComponent';
import { WebGPU3DRenderComponent } from '../../components/rendering/render/WebGPU3DRenderComponent';
import { SystemPriorities } from '../../constants/systemPriorities';
import type { Entity } from '../../core/ecs/Entity';
import { System } from '../../core/ecs/System';
import { resolveGLTFModel } from './skeletonModel';

/**
 * Shows and hides the parts bound by each ParameterVisibilityComponent from this frame's
 * animation curves (AnimCurvesComponent, sampled by SkeletalAnimationSystem): a part shows while
 * its parameter is below the threshold and every part carrying it shows.
 */
export class ParameterVisibilitySystem extends System {
  constructor() {
    super('ParameterVisibilitySystem', SystemPriorities.ANIMATION_DRIVEN, 'render');
  }

  update(): void {
    for (const entity of this.world.getEntitiesWithComponents([
      ParameterVisibilityComponent,
      WebGPU3DRenderComponent,
    ])) {
      const visibility = entity.getComponent<ParameterVisibilityComponent>(
        ParameterVisibilityComponent.componentName,
      );
      const render = entity.getComponent<WebGPU3DRenderComponent>(
        WebGPU3DRenderComponent.componentName,
      );
      const gate = !visibility.animatorStatesOnly || playsAnimatorState(entity);
      const curves = entity.tryGetComponent(AnimCurvesComponent)?.values;
      const own = visibility.bindings.map(
        ({ parameter }) =>
          gate &&
          (parameter === null ||
            (curves?.get(parameter) ?? visibility.defaultValue) < visibility.hiddenFrom),
      );
      visibility.shown = visibility.bindings.map((_, index) => {
        for (let part: number | undefined = index; part !== undefined;) {
          if (!own[part]) return false;
          part = visibility.bindings[part].host;
        }
        return true;
      });
      visibility.bindings.forEach(({ instances }, index) => {
        for (const instance of instances) {
          render.setInstanceVisible(instance, visibility.shown[index]);
        }
      });
    }
  }
}

// Whether the entity's playing clip is a state of its own Animator controller
function playsAnimatorState(entity: Entity): boolean {
  const skeleton = entity.tryGetComponent(SkeletonComponent);
  const clip = skeleton && resolveGLTFModel(entity)?.animations?.[skeleton.clipIndex];
  const name = clip?.name;
  if (name === undefined) return false;
  return (entity.tryGetComponent(AnimatorStateComponent)?.statesOf(name).length ?? 0) > 0;
}
