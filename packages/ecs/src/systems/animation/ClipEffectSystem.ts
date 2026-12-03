import { Transform3DComponent } from '../../components/physics/Transform3DComponent';
import {
  ClipEffectsComponent,
  type ClipEffectTrigger,
  type LoadedClipEffect,
} from '../../components/rendering/ClipEffectsComponent';
import { ParticleEffectComponent } from '../../components/rendering/ParticleEffectComponent';
import { ParticleRenderComponent } from '../../components/rendering/ParticleRenderComponent';
import { SkeletonComponent } from '../../components/rendering/SkeletonComponent';
import { SocketComponent } from '../../components/rendering/SocketComponent';
import { WebGPU3DRenderComponent } from '../../components/rendering/render/WebGPU3DRenderComponent';
import { SystemPriorities } from '../../constants/systemPriorities';
import { Entity } from '../../core/ecs/Entity';
import { System } from '../../core/ecs/System';
import { ClipPoseSampler } from '@renderer/assets/clipPose';
import type { GLTFModel } from '@renderer/assets/GltfModel';
import { mat4, vec3 } from 'gl-matrix';
import { resolveGLTFModel } from './skeletonModel';
import { placeOnSocket } from './socketPlacement';

// A stationary effect is created at its mount's world point and rotation
const STATIONARY_PLACEMENT = { rotation: true, scale: false, offset: [0, 0, 0] } as const;

/**
 * Spawns the effects a host's playing clip brings (ClipEffectsComponent) and retires the
 * previous clip's. Of the states that share a clip, the chosen one's effects play; choosing
 * another swaps them in on the clip clock, so they stand where that entry would have them.
 *
 * The effects on stage are a function of the clip each host plays, however it came to play it
 * (a pick, an entrance handing over to its idle): the system compares the playing clip with
 * the one whose effects it spawned. A clip's effects run on the host's clip clock from the
 * clip's start, so a paused, scrubbed or restarted clip re-simulates them to its playhead. The
 * clock is the time the clip has played (SkeletonComponent.elapsed), not its wrapping playhead:
 * an Animator state fires its effects when it is entered, and a looping motion does not
 * re-enter it, so a looping clip's effects run on through its loops on their own timing. When
 * the clip changes, the effects whose trigger finishes on exit go with it, and the others stay
 * on as leftovers the way the client lets them outlive the state that fired them: rebased onto
 * the new clip's playhead so their own time runs on (again at every later change), removed
 * once they are done or when the playhead goes back before the latest change.
 *
 * A stationary effect is placed where its node is when its state is entered — the clip's start
 * — evaluated from the clip, not taken from the live pose: an effect can spawn late (its file
 * arriving after the clip started, a seek into the middle of the clip) and must stand where it
 * would have been placed.
 *
 * Runs after the pose is composed and before SocketSystem places the frame's carried entities,
 * so an effect is emitted from its node the frame it spawns.
 */
export class ClipEffectSystem extends System {
  private readonly parent = mat4.create();
  private readonly node = mat4.create();
  private readonly placed = mat4.create();
  private readonly poses = new ClipPoseSampler();

  constructor() {
    super('ClipEffectSystem', SystemPriorities.CLIP_EFFECTS, 'render');
  }

  update(): void {
    for (const host of this.world.getEntitiesWithComponents([
      ClipEffectsComponent,
      SkeletonComponent,
    ])) {
      const clips = host.getComponent<ClipEffectsComponent>(ClipEffectsComponent.componentName);
      const skeleton = host.getComponent<SkeletonComponent>(SkeletonComponent.componentName);
      // The pose places the effects: nothing spawns before the host's first one
      const model = resolveGLTFModel(host);
      if (!skeleton.initialized || !model) continue;
      const clip = model.animations?.[skeleton.clipIndex]?.name;

      if (clips.restart) {
        clips.restart = false;
        for (const { entity } of [...clips.spawned, ...clips.leftovers]) this.remove(entity);
        clips.spawned = [];
        clips.leftovers = [];
        clips.clip = undefined;
      }
      if (clip !== clips.clip) this.changeClip(clips, skeleton, clip);
      this.retireLeftovers(clips, skeleton);
      this.spawnReady(host, model, clips, skeleton);

      const visible = host.hasComponent(WebGPU3DRenderComponent.componentName)
        ? host
            .getComponent<WebGPU3DRenderComponent>(WebGPU3DRenderComponent.componentName)
            .isVisible()
        : true;
      for (const { entity } of [...clips.spawned, ...clips.leftovers]) {
        const render = this.world
          .getEntityById(entity)
          ?.getComponent<ParticleRenderComponent>(ParticleRenderComponent.componentName);
        if (render) render.visible = visible;
      }
    }
  }

  private changeClip(
    clips: ClipEffectsComponent,
    skeleton: SkeletonComponent,
    clip: string | undefined,
  ): void {
    // A trigger that finishes on exit is destroyed with its state; the rest outlive it
    const carried = [
      ...clips.leftovers.map(({ entity }) => entity),
      ...clips.spawned.flatMap(({ entity, trigger }) => {
        if (!trigger.finishOnExit) return [entity];
        this.remove(entity);
        return [];
      }),
    ];
    clips.leftovers = carried.flatMap((entity) => {
      const fx = this.effectOf(entity);
      if (!fx) return [];
      // The effect's own time carries on from where it stands, on the new clip's playhead
      fx.startTime = skeleton.elapsed - fx.time;
      fx.emitter?.segments.push({
        from: fx.time,
        clip: skeleton.clipIndex,
        played: skeleton.elapsed,
        loop: skeleton.loop,
      });
      return [{ entity, handoff: skeleton.elapsed }];
    });
    clips.spawned = [];
    clips.clip = clip;
  }

  private retireLeftovers(clips: ClipEffectsComponent, skeleton: SkeletonComponent): void {
    clips.leftovers = clips.leftovers.filter(({ entity, handoff }) => {
      const fx = this.effectOf(entity);
      if (fx && !fx.finished && skeleton.elapsed >= handoff) return true;
      this.remove(entity);
      return false;
    });
  }

  private spawnReady(
    host: Entity,
    model: GLTFModel,
    clips: ClipEffectsComponent,
    skeleton: SkeletonComponent,
  ) {
    const triggers = clips.clip === undefined ? [] : clips.triggersOf(clips.clip);
    // The spawned effects are the chosen state's: another state's go with no play-out, the
    // clip now stands for an entry that never fired them
    clips.spawned = clips.spawned.filter(({ entity, trigger }) => {
      if (triggers.includes(trigger)) return true;
      this.remove(entity);
      return false;
    });
    for (const trigger of triggers) {
      if (clips.spawned.some((spawned) => spawned.trigger === trigger)) continue;
      const loaded = clips.effects.get(trigger.effect);
      if (!loaded) continue;
      clips.spawned.push({
        entity: this.spawn(host, model, skeleton, trigger, loaded),
        trigger,
      });
    }
  }

  private spawn(
    host: Entity,
    model: GLTFModel,
    skeleton: SkeletonComponent,
    trigger: ClipEffectTrigger,
    loaded: LoadedClipEffect,
  ): string {
    const world = this.world;
    const entity = world.createEntity('effect');
    entity.setLabel(`${host.getLabel() || host.id}/${trigger.effect}`);
    const transform = world.createComponent(Transform3DComponent, {
      position: [0, 0, 0],
      rotation: [0, 0, 0],
      scale: [1, 1, 1],
    }) as Transform3DComponent;
    entity.addComponent(transform);
    const stationaryOn = trigger.stationary ? model.animations?.[skeleton.clipIndex] : undefined;
    if (stationaryOn) {
      // The mount at the clip's start, kept: its point and rotation at the Animator's scale
      const hostTransform = host.getComponent<Transform3DComponent>(
        Transform3DComponent.componentName,
      );
      this.poses.nodeMatrix(model, stationaryOn, 0, trigger.node, this.node);
      placeOnSocket(this.placed, this.node, trigger.local, STATIONARY_PLACEMENT);
      mat4.scale(this.placed, this.placed, trigger.animatorScale as vec3);
      mat4.multiply(
        this.parent,
        (hostTransform?.getWorldMatrix() ?? mat4.create()) as mat4,
        this.placed,
      );
      transform.parentMatrix = Float32Array.from(this.parent);
    } else {
      entity.addComponent(
        world.createComponent(SocketComponent, {
          host: host.id,
          node: trigger.node,
          local: trigger.local,
          follow: trigger.follow,
        }),
      );
    }
    entity.addComponent(
      world.createComponent(ParticleEffectComponent, {
        effect: loaded.effect,
        resources: loaded.resources,
        clock: { kind: 'clip', host: host.id },
        startTime: 0,
        // A carried effect's past poses come from the clip it started on (and any it is
        // handed over to): its effect time 0 is that clip's start
        emitter: !stationaryOn
          ? {
              host: host.id,
              node: trigger.node,
              local: Float32Array.from(trigger.local),
              follow: trigger.follow,
              segments: [{ from: 0, clip: skeleton.clipIndex, played: 0, loop: skeleton.loop }],
            }
          : undefined,
      }),
    );
    entity.addComponent(
      world.createComponent<ParticleRenderComponent, typeof ParticleRenderComponent>(
        ParticleRenderComponent,
        {},
      ),
    );
    world.addEntity(entity);
    return entity.id;
  }

  private effectOf(id: string): ParticleEffectComponent | undefined {
    const entity = this.world.getEntityById(id);
    return entity?.hasComponent(ParticleEffectComponent.componentName)
      ? entity.getComponent<ParticleEffectComponent>(ParticleEffectComponent.componentName)
      : undefined;
  }

  private remove(id: string): void {
    const entity = this.world.getEntityById(id);
    if (entity) this.world.removeEntity(entity);
  }
}
