import { SkillCastComponent } from '../../components/combat/SkillCastComponent';
import { SquadMemberComponent } from '../../components/movement/SquadMemberComponent';
import { ParameterVisibilityComponent } from '../../components/rendering/ParameterVisibilityComponent';
import { ParticleRenderComponent } from '../../components/rendering/ParticleRenderComponent';
import { UltimateShowComponent } from '../../components/rendering/UltimateShowComponent';
import { VisibilityParentComponent } from '../../components/rendering/VisibilityParentComponent';
import { WebGPU3DRenderComponent } from '../../components/rendering/render/WebGPU3DRenderComponent';
import type { Entity } from '../../core/ecs/Entity';
import type { World } from '../../core/ecs/World';

// An entity's own switch: its mesh render component's, else its particle batches', else on
function ownVisible(entity: Entity): boolean {
  const mesh = entity.tryGetComponent(WebGPU3DRenderComponent);
  if (mesh) return mesh.isVisible();
  const particles = entity.tryGetComponent(ParticleRenderComponent);
  if (particles) return particles.visible;
  return true;
}

/**
 * Whether an entity is drawn this frame: its own switch, and its visibility parent's
 * (VisibilityParentComponent), up the chain, and the parent's part it hangs on. An entity whose
 * parent is gone is not drawn.
 */
export function isDrawn(world: World, entity: Entity): boolean {
  for (let current: Entity | undefined = entity; current;) {
    if (!ownVisible(current)) return false;
    const link = current.tryGetComponent(VisibilityParentComponent);
    if (!link) return true;
    current = world.getEntityById(link.parent);
    if (!current) return false;
    if (link.part !== undefined) {
      const parts = current.tryGetComponent(ParameterVisibilityComponent);
      if (parts && !parts.shown[link.part]) return false;
    }
  }
  return true;
}

/**
 * What an ultimate show leaves in view besides its casters. The game culls the whole squad;
 * `showSquad` keeps the casters' squad mates (SquadMemberComponent) and what is drawn with them,
 * the level still culled.
 */
export const ultimateShowSettings = { showSquad: false };

/**
 * The casters whose ultimate show is on this frame (UltimateShowComponent); undefined when
 * none is, and the camera draws everything.
 */
export function ultimateShowCasters(world: World): ReadonlySet<string> | undefined {
  let casters: Set<string> | undefined;
  for (const entity of world.getEntitiesWithComponents([
    UltimateShowComponent,
    SkillCastComponent,
  ])) {
    const cast = entity.getComponent<SkillCastComponent>(SkillCastComponent.componentName);
    const show = entity.getComponent<UltimateShowComponent>(UltimateShowComponent.componentName);
    if (show.showing(cast.skill, cast.elapsed)) (casters ??= new Set()).add(entity.id);
  }
  return casters;
}

/**
 * Whether the camera's culling lets an entity through: with no ultimate show on, everything;
 * during one, the casters (`casters`, ultimateShowCasters) and what is drawn with them, the
 * entity at the top of its VisibilityParentComponent chain being a caster — or a squad member,
 * when ultimateShowSettings keeps the squad.
 */
export function passesCulling(
  world: World,
  entity: Entity,
  casters: ReadonlySet<string> | undefined,
): boolean {
  if (!casters) return true;
  for (let current: Entity | undefined = entity; current;) {
    const link = current.tryGetComponent(VisibilityParentComponent);
    if (!link) {
      return (
        casters.has(current.id) ||
        (ultimateShowSettings.showSquad && !!current.tryGetComponent(SquadMemberComponent))
      );
    }
    current = world.getEntityById(link.parent);
  }
  return false;
}
