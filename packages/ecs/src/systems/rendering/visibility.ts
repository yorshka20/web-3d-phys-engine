import { ParameterVisibilityComponent } from '../../components/rendering/ParameterVisibilityComponent';
import { ParticleRenderComponent } from '../../components/rendering/ParticleRenderComponent';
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
