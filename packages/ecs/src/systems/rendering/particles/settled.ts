import { AnimGraphComponent } from '../../../components/rendering/AnimGraphComponent';
import { ClipEffectsComponent } from '../../../components/rendering/ClipEffectsComponent';
import { ParticleEffectComponent } from '../../../components/rendering/ParticleEffectComponent';
import { World } from '../../../core/ecs/World';
import { PARTICLE_STEP } from './ParticleEffectSimulation';

/**
 * Whether every clip-clocked effect has been simulated to its host clip's playhead and no
 * host waits to respawn its clip effects. A far seek catches up over several frames, so a
 * picture of a paused clip shows its effects only once this holds.
 */
export function clipEffectsCaughtUp(world: World): boolean {
  for (const host of world.getEntitiesWithComponents([ClipEffectsComponent])) {
    if (host.getComponent<ClipEffectsComponent>(ClipEffectsComponent.componentName).restart) {
      return false;
    }
  }
  for (const entity of world.getEntitiesWithComponents([ParticleEffectComponent])) {
    const fx = entity.getComponent<ParticleEffectComponent>(ParticleEffectComponent.componentName);
    if (fx.clock.kind !== 'clip') continue;
    const playing = world
      .getEntityById(fx.clock.host)
      ?.tryGetComponent(AnimGraphComponent)?.current;
    if (!playing) continue;
    if (!fx.simulation) return false;
    const target = Math.max(0, playing.elapsed - fx.startTime);
    if (Math.abs(target - fx.time) > PARTICLE_STEP) return false;
  }
  return true;
}
