import { lightShareAt, runsAt, seenAt } from '@animation/cutscene/evaluate';
import {
  CutsceneComponent,
  type CutscenePlayer,
} from '../../components/cutscene/CutsceneComponent';
import { ClothComponent } from '../../components/rendering/ClothComponent';
import { EntityRenderVfxComponent } from '../../components/rendering/EntityRenderVfxComponent';
import { LightSource3DComponent } from '../../components/rendering/LightSource3DComponent';
import { ParticleEffectComponent } from '../../components/rendering/ParticleEffectComponent';
import { SequenceComponent } from '../../components/rendering/SequenceComponent';
import { SystemPriorities } from '../../constants/systemPriorities';
import type { Entity } from '../../core/ecs/Entity';
import { System } from '../../core/ecs/System';
import { endCutscene, setShown } from '../../entities/cutscene';

/**
 * Moves each cutscene's time on (CutsceneComponent), by its soundtrack's clock while that tells
 * one, and has everything on the timeline follow: the actors' tracks (their SequenceRuns read the
 * time), whether they are seen, their effects, and the cutscene's own lights. The end takes the cutscene away (endCutscene),
 * a frame after its last was shown; one with a loop goes round in it instead, the time going back
 * to its start.
 *
 * It runs on the presentation clock, to stop the sound while the world's time is stopped.
 */
export class CutsceneSystem extends System {
  constructor() {
    super('CutsceneSystem', SystemPriorities.CUTSCENE, 'render', { clock: 'presentation' });
  }

  update(frameDelta: number): void {
    for (const entity of this.world.getEntitiesWithComponents([CutsceneComponent])) {
      const scene = entity.getComponent<CutsceneComponent>(CutsceneComponent.componentName);
      const step = this.world.simulationStep(frameDelta);
      if (scene.playing && !scene.jumped && step > 0) {
        if (scene.time < scene.cutscene.duration || goesRound(scene)) {
          this.advance(scene, step);
        } else if (scene.hold) {
          scene.playing = false;
        } else {
          endCutscene(this.world, entity);
          continue;
        }
      }
      this.sound(scene);
      for (const player of scene.players) {
        const actor = this.world.getEntityById(player.entity);
        if (actor) this.follow(scene, player, actor);
      }
      for (const { light, entity: lamp } of scene.lamps) {
        const source = this.world.getEntityById(lamp)?.tryGetComponent(LightSource3DComponent);
        if (source) source.weight = lightShareAt(light, scene.time);
      }
      scene.jumped = false;
    }
  }

  private advance(scene: CutsceneComponent, step: number): void {
    const heard = scene.heardAt > 0 ? scene.soundtrack?.now() : undefined;
    const time = heard ?? scene.time + step * scene.speed;
    const { loop, duration } = scene.cutscene;
    if (loop && goesRound(scene) && time >= loop.start + loop.duration) {
      scene.time = loop.start + ((time - loop.start) % loop.duration);
      // What is heard ran on past the loop: it plays again from where the time went back to
      scene.heardAt = 0;
    } else {
      scene.time = Math.min(time, duration);
    }
  }

  // Has the soundtrack play as the timeline does
  private sound(scene: CutsceneComponent): void {
    const runs = scene.playing && !this.world.isTimeStopped();
    const speed = runs ? scene.speed * this.world.getTimeScale() : 0;
    if (speed === scene.heardAt && !(scene.jumped && speed > 0)) return;
    scene.heardAt = speed;
    if (speed > 0) scene.soundtrack?.play(scene.cutscene, scene.time, speed);
    else scene.soundtrack?.stop();
  }

  private follow(scene: CutsceneComponent, { actor, run }: CutscenePlayer, entity: Entity): void {
    const { time, jumped } = scene;
    setShown(entity, seenAt(actor.visible, time));
    const sequence = entity.tryGetComponent(SequenceComponent);
    if (sequence) sequence.playing = scene.playing && !jumped;
    if (jumped) {
      run.seek(time);
      // The cloth was never in between: it starts again from the pose
      const cloth = entity.tryGetComponent(ClothComponent);
      if (cloth) cloth.hasPrevious = false;
    }
    const effect = entity.tryGetComponent(ParticleEffectComponent);
    if (effect) {
      // Waiting at its start it was elsewhere (the cutscene may take it over mid-frame, not yet
      // placed): it emits from where it is now, not on the way from there
      if (jumped && effect.time === 0) effect.simulation = undefined;
      // An effect plays from where it comes into view; out of it, it waits
      const span = actor.visible?.find((candidate) => runsAt(candidate, time));
      if (span) effect.elapsed = time - span.start + (span.in ?? 0);
      else if (!actor.visible) effect.elapsed = time;
    }
    const looks = actor.looks && entity.tryGetComponent(EntityRenderVfxComponent);
    if (looks) looks.elapsed = time;
  }
}

// Whether the time is one the loop is entered from: past its end, sought there, the rest plays out
function goesRound({ cutscene: { loop }, time }: CutsceneComponent): boolean {
  return !!loop && time <= loop.start + loop.duration;
}
