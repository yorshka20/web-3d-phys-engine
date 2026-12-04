import { ParticleRenderComponent } from '../../components/rendering/ParticleRenderComponent';
import { VisibilityParentComponent } from '../../components/rendering/VisibilityParentComponent';
import { WebGPU3DRenderComponent } from '../../components/rendering/render/WebGPU3DRenderComponent';
import type { Entity } from '../../core/ecs/Entity';
import type { World } from '../../core/ecs/World';

// An entity's own switch: its mesh render component's, else its particle batches', else on
function ownVisible(entity: Entity): boolean {
  if (entity.hasComponent(WebGPU3DRenderComponent.componentName)) {
    return entity
      .getComponent<WebGPU3DRenderComponent>(WebGPU3DRenderComponent.componentName)
      .isVisible();
  }
  if (entity.hasComponent(ParticleRenderComponent.componentName)) {
    return entity.getComponent<ParticleRenderComponent>(ParticleRenderComponent.componentName)
      .visible;
  }
  return true;
}

/**
 * Whether an entity is drawn this frame: its own switch, and its visibility parent's
 * (VisibilityParentComponent), up the chain. An entity whose parent is gone is not drawn.
 */
export function isDrawn(world: World, entity: Entity): boolean {
  for (let current: Entity | undefined = entity; current;) {
    if (!ownVisible(current)) return false;
    if (!current.hasComponent(VisibilityParentComponent.componentName)) return true;
    const parent = current.getComponent<VisibilityParentComponent>(
      VisibilityParentComponent.componentName,
    ).parent;
    current = world.getEntityById(parent);
    if (!current) return false;
  }
  return true;
}
