import { AnimGraphComponent } from '../../components/rendering/AnimGraphComponent';
import { EntityRenderVfxComponent } from '../../components/rendering/EntityRenderVfxComponent';
import { ParameterToggleComponent } from '../../components/rendering/ParameterToggleComponent';
import { SkeletonComponent } from '../../components/rendering/SkeletonComponent';
import { WebGPU3DRenderComponent } from '../../components/rendering/render/WebGPU3DRenderComponent';
import { SystemPriorities } from '../../constants/systemPriorities';
import type { Entity } from '../../core/ecs/Entity';
import { System } from '../../core/ecs/System';
import { sampleClipParameter } from '@animation/clip/parameters';
import { clipTimeAt } from '@animation/clip/pose';
import { clipTagged } from '@animation/clip/tags';
import { toggleDrawn, type ToggleEvent } from './parameterToggle';

/**
 * Runs every ParameterToggleComponent's state machine over its driver's clip play, sets the
 * entity's own visibility from it and plays its transition effects. The machine replays the
 * clip at a fixed step from the clip itself, so a paused or sought clip shows the state its play
 * reaches. Drawn only once the driver has a pose, which whatever carries the entity is placed by.
 */
export class ParameterToggleSystem extends System {
  constructor() {
    super('ParameterToggleSystem', SystemPriorities.ANIMATION_DRIVEN, 'render');
  }

  update(): void {
    for (const entity of this.world.getEntitiesWithComponents([
      ParameterToggleComponent,
      WebGPU3DRenderComponent,
    ])) {
      const toggle = entity.getComponent<ParameterToggleComponent>(
        ParameterToggleComponent.componentName,
      );
      const render = entity.getComponent<WebGPU3DRenderComponent>(
        WebGPU3DRenderComponent.componentName,
      );
      const driver = this.world.getEntityById(toggle.driver);
      const skeleton = driver?.tryGetComponent(SkeletonComponent);
      const playing = driver?.tryGetComponent(AnimGraphComponent)?.current;
      if (!skeleton || !playing) {
        render.setVisible(false);
        continue;
      }
      const { clip, loop, speed } = playing;
      const ignored = clipTagged(clip, toggle.ignoredIn);
      const undriven = clipTagged(clip, toggle.shownUndrivenIn);
      const { timeline } = toggle;
      const { restarted, events } = timeline.update(
        {
          clip,
          elapsed: playing.elapsed,
          value: (played) =>
            ignored
              ? undefined
              : sampleClipParameter(
                  clip.parameters,
                  toggle.parameter,
                  clipTimeAt(clip, played * speed, loop),
                ),
          undriven,
        },
        toggle.disappearDuration,
        toggle.shownAtMost,
      );
      playTransitions(entity, toggle, restarted, events);
      const wanted = timeline.driven ? toggleDrawn(timeline.state) : undriven;
      render.setVisible(toggle.enabled && skeleton.initialized && wanted);
    }
  }
}

/**
 * The effect side of the machine (the prop's appear / disappear effects), on the machine's clock:
 * every transition stops both effect lists, then plays the one it names. A restarted machine drops
 * the calls it made before.
 */
function playTransitions(
  entity: Entity,
  toggle: ParameterToggleComponent,
  restarted: boolean,
  events: readonly ToggleEvent[],
): void {
  const vfx = entity.tryGetComponent(EntityRenderVfxComponent);
  if (!vfx) return;
  if (restarted) vfx.clear();
  vfx.elapsed = toggle.timeline.time;
  for (const { at, transition } of events) {
    for (const name of toggle.appear) vfx.stop(name, at);
    for (const name of toggle.disappear) vfx.stop(name, at);
    const play =
      transition.play === 'appear'
        ? toggle.appear
        : transition.play === 'disappear'
          ? toggle.disappear
          : [];
    for (const name of play) vfx.play(name, at);
  }
}
