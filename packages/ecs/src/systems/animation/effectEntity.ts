import { Transform3DComponent } from '../../components/physics/Transform3DComponent';
import {
  ParticleEffectComponent,
  type ParticleEffectProps,
} from '../../components/rendering/ParticleEffectComponent';
import { ParticleRenderComponent } from '../../components/rendering/ParticleRenderComponent';
import {
  SocketComponent,
  type SocketComponentProps,
} from '../../components/rendering/SocketComponent';
import { VisibilityParentComponent } from '../../components/rendering/VisibilityParentComponent';
import { World } from '../../core/ecs/World';

export interface EffectEntityProps {
  label: string;
  effect: ParticleEffectProps;
  // Carried on a node of a posed host; absent, the root stays where `parentMatrix` puts it
  socket?: SocketComponentProps;
  // World matrix of a root that is not carried, column-major 4x4
  parentMatrix?: Float32Array;
  // The entity the effect is drawn with (VisibilityParentComponent)
  visibilityParent?: string;
}

/**
 * Adds a playing particle effect to the world: its root transform, the socket that carries it
 * if any, the effect and the component its batches are drawn from. Returns the entity id.
 */
export function addEffectEntity(world: World, props: EffectEntityProps): string {
  const entity = world.createEntity('effect');
  entity.setLabel(props.label);
  const transform = world.createComponent(Transform3DComponent, {
    position: [0, 0, 0],
    rotation: [0, 0, 0],
    scale: [1, 1, 1],
  }) as Transform3DComponent;
  if (props.parentMatrix) transform.parentMatrix = props.parentMatrix;
  entity.addComponent(transform);
  if (props.socket) entity.addComponent(world.createComponent(SocketComponent, props.socket));
  if (props.visibilityParent !== undefined) {
    entity.addComponent(
      world.createComponent(VisibilityParentComponent, { parent: props.visibilityParent }),
    );
  }
  entity.addComponent(world.createComponent(ParticleEffectComponent, props.effect));
  entity.addComponent(
    world.createComponent<ParticleRenderComponent, typeof ParticleRenderComponent>(
      ParticleRenderComponent,
      {},
    ),
  );
  world.addEntity(entity);
  return entity.id;
}
