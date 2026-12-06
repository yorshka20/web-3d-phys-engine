import { SkillCastComponent } from '../../components/combat/SkillCastComponent';
import {
  type SkillWeaponParameterWrite,
  SkillWeaponComponent,
  type SkillWeaponTimeline,
} from '../../components/combat/SkillWeaponComponent';
import { AnimGraphComponent } from '../../components/rendering/AnimGraphComponent';
import { SkeletonComponent } from '../../components/rendering/SkeletonComponent';
import { WebGPU3DRenderComponent } from '../../components/rendering/render/WebGPU3DRenderComponent';
import { SystemPriorities } from '../../constants/systemPriorities';
import { System } from '../../core/ecs/System';
import type { AnimGraphInstance } from '@animation/graph/program';

/**
 * Plays the host's cast on each SkillWeaponComponent's weapon, after the cast is known for the
 * frame: the timeline's parameter writes go to the weapon's own graph as the cast passes their
 * frames (taken by the graph on its next step), and the visibility the cast set last holds
 * until the cast ends; outside a cast's say the weapon shows as its idle / fight rule has it.
 * A cast stopped before an animation's end gets that animation's interruption write.
 */
export class SkillWeaponSystem extends System {
  constructor() {
    super('SkillWeaponSystem', SystemPriorities.SKILL_EFFECTS, 'render');
  }

  update(): void {
    for (const entity of this.world.getEntitiesWithComponents([
      SkillWeaponComponent,
      WebGPU3DRenderComponent,
    ])) {
      const weapon = entity.getComponent<SkillWeaponComponent>(SkillWeaponComponent.componentName);
      const render = entity.getComponent<WebGPU3DRenderComponent>(
        WebGPU3DRenderComponent.componentName,
      );
      const graph = entity.tryGetComponent(AnimGraphComponent)?.graph;
      const host = this.world.getEntityById(weapon.host);
      const cast = host?.tryGetComponent(SkillCastComponent);

      if (cast?.cast !== weapon.seenCast || cast?.skill !== weapon.seenSkill) {
        const ended = weapon.seenSkill && weapon.bySkill.get(weapon.seenSkill);
        if (ended && graph) interrupt(ended, weapon.seenElapsed, graph);
        weapon.seenCast = cast?.cast ?? 0;
        weapon.seenSkill = cast?.skill;
        weapon.seenElapsed = Number.NEGATIVE_INFINITY;
      }
      const timeline = weapon.seenSkill ? weapon.bySkill.get(weapon.seenSkill) : undefined;
      let visible: boolean | undefined;
      if (timeline && cast) {
        const from = weapon.seenElapsed;
        const to = cast.elapsed;
        if (graph) {
          for (const animation of timeline.animations) {
            if (from < animation.start && animation.start <= to) write(graph, animation.set);
            if (animation.onEnd && from < animation.end && animation.end <= to) {
              write(graph, animation.onEnd);
            }
          }
        }
        weapon.seenElapsed = to;
        for (const entry of timeline.visibility) if (entry.start <= to) visible = entry.visible;
      }
      if (visible === undefined) {
        const clip = host?.tryGetComponent(AnimGraphComponent)?.current?.clip.name ?? '';
        visible = weapon.fightClip.test(clip) ? weapon.shown.fight : weapon.shown.idle;
      }
      const posed =
        (host?.tryGetComponent(SkeletonComponent)?.initialized ?? false) &&
        (entity.tryGetComponent(SkeletonComponent)?.initialized ?? true);
      render.setVisible(visible && posed);
    }
  }
}

// The interruption writes of the animations a cast stopped at `elapsed` left under way
function interrupt(timeline: SkillWeaponTimeline, elapsed: number, graph: AnimGraphInstance): void {
  for (const animation of timeline.animations) {
    if (animation.onInterrupt && animation.start <= elapsed && elapsed < animation.end) {
      write(graph, animation.onInterrupt);
    }
  }
}

function write(graph: AnimGraphInstance, change: SkillWeaponParameterWrite): void {
  if (change.kind === 'trigger') graph.trigger(change.param);
  else graph.set(change.param, change.value);
}
