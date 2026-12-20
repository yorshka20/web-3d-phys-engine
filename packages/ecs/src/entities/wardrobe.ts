import { type BodyCapsule, fitBodyCapsules } from '@animation/cloth/capsules';
import { skeletonCloth } from '@animation/cloth/chains';
import { attachSkinnedClothRig } from '@renderer/assets/clothWeave';
import type { GLTFModel } from '@renderer/assets/GltfModel';
import { skinnedVertices } from '@renderer/assets/skinnedVertices';
import { instancesMovedBy } from '@renderer/assets/skinRegion';
import { geometryTriangles } from '@renderer/geometry/subset';
import { mat4 } from 'gl-matrix';
import { Mesh3DComponent } from '../components/physics/mesh/Mesh3DComponent';
import { Transform3DComponent } from '../components/physics/Transform3DComponent';
import { AnimGraphComponent } from '../components/rendering/AnimGraphComponent';
import { ClothComponent } from '../components/rendering/ClothComponent';
import { PoseSourceComponent } from '../components/rendering/PoseSourceComponent';
import { SkeletonComponent } from '../components/rendering/SkeletonComponent';
import { SocketComponent } from '../components/rendering/SocketComponent';
import { VisibilityParentComponent } from '../components/rendering/VisibilityParentComponent';
import { MeshRenderComponent } from '../components/rendering/render/MeshRenderComponent';
import type { Entity } from '../core/ecs/Entity';
import type { World } from '../core/ecs/World';
import {
  bodyTriangles,
  drawnNodes,
  hiddenBody,
  type Outfit,
  trianglesOver,
  type WardrobeBody,
  type WardrobeItem,
  wornItems,
} from '../wardrobe/outfit';

/** A model items come from, on stage: one entity, of which the nodes of the items worn are drawn. */
export interface WardrobeSource {
  id: string;
  entity: Entity;
  model: GLTFModel;
  items: readonly WardrobeItem[];
  // The model's mesh instances that hang from chains of its own (hair, skirts, ribbons), which
  // are simulated; none on a body that plays its own clips (no leadSlot)
  hanging: ReadonlySet<number>;
}

/** A complete body with the sources of what it wears. */
export interface DressedBody {
  world: World;
  body: Entity;
  model: GLTFModel;
  shape: WardrobeBody;
  // The joints every source has and the body with them: what is posed alike across them
  shared: (joint: string) => boolean;
  // The source of the item in this slot poses the body and the others (it plays the clips); with
  // the slot empty, the first source something is worn of. Absent: the body plays its own clips
  // and poses every source
  leadSlot?: string;
  sources: Map<string, WardrobeSource>;
}

// A body's limbs, which what hangs from any of its sources is kept out of
const limbsOf = new WeakMap<GLTFModel, BodyCapsule[]>();

// Gives a source the cloth of its own chains: posed by another source's joints it has no
// animation for them, so they are simulated
function attachChains(dressed: DressedBody, model: GLTFModel): ReadonlySet<number> {
  const { shared } = dressed;
  if (!model.cloth) {
    let limbs = limbsOf.get(dressed.model);
    if (!limbs) {
      limbs = fitBodyCapsules(dressed.model, shared, skinnedVertices(dressed.model));
      limbsOf.set(dressed.model, limbs);
    }
    attachSkinnedClothRig(model, skeletonCloth(model, shared, skinnedVertices(model), limbs), {
      weave: false,
    });
  }
  const { node, parent } = model.cloth!;
  return instancesMovedBy(model, new Set(node.filter((_, i) => parent[i] >= 0)));
}

/**
 * Puts the loaded model `assetId` on the body as the source of `items`, nothing of it drawn until
 * an outfit wears one of them (dressBody). It stands where the body does and is hidden with it,
 * and stays hidden until its caller shows it (MeshRenderComponent.visible).
 */
export function addWardrobeSource(
  dressed: DressedBody,
  id: string,
  assetId: string,
  model: GLTFModel,
  items: readonly WardrobeItem[],
): WardrobeSource {
  const { world, body } = dressed;
  // Before the entity takes its skeleton from the model: the cloth adds joints to it
  const hanging = dressed.leadSlot === undefined ? new Set<number>() : attachChains(dressed, model);
  const entity = world.createEntity('object');
  entity.setLabel(`${body.getLabel()}/${id}`);
  entity.addComponent(
    world.createComponent(Mesh3DComponent, {
      descriptor: { type: 'gltf', primitiveType: 'triangle-list', assetId },
    }),
  );
  entity.addComponent(
    world.createComponent(Transform3DComponent, {
      position: [0, 0, 0],
      rotation: [0, 0, 0],
      scale: [1, 1, 1],
    }),
  );
  entity.addComponent(world.createComponent(SkeletonComponent, {}));
  // A leading source plays the clips; the others keep their bind pose but for what they take
  // of the leader's
  entity.addComponent(world.createComponent(AnimGraphComponent, {}));
  const cloth = world.createComponent(ClothComponent, {});
  cloth.enabled = false;
  entity.addComponent(cloth);
  entity.addComponent(
    world.createComponent(SocketComponent, { host: body.id, local: mat4.create() }),
  );
  entity.addComponent(world.createComponent(VisibilityParentComponent, { parent: body.id }));
  entity.addComponent(world.createComponent(MeshRenderComponent, { visible: false }));
  world.addEntity(entity);
  const source = { id, entity, model, items, hanging };
  dressed.sources.set(id, source);
  return source;
}

const renderOf = (entity: Entity) =>
  entity.getComponent<MeshRenderComponent>(MeshRenderComponent.componentName);

function nodeName(model: GLTFModel, instance: number): string | undefined {
  return model.nodes?.[model.instances[instance].node]?.name;
}

// Draws of a model's instance the triangles `kept` names of its one primitive, or all of them
function drawTriangles(entity: Entity, model: GLTFModel, instance: number, kept?: Uint32Array) {
  const { geometry } = model.meshes[model.instances[instance].meshIndex].primitives[0];
  renderOf(entity).setGeometry(instance, 0, kept && geometryTriangles(geometry, kept));
}

// Poses `entity` by `leader`'s shared joints, or leaves it to itself
function follow(dressed: DressedBody, entity: Entity, leader: Entity | undefined): void {
  const pose = entity.tryGetComponent(PoseSourceComponent);
  if (!leader || leader === entity) {
    if (pose) entity.removeComponent(PoseSourceComponent.componentName);
  } else if (pose) {
    pose.source = leader.id;
  } else {
    entity.addComponent(
      dressed.world.createComponent(PoseSourceComponent, {
        source: leader.id,
        follows: dressed.shared,
      }),
    );
  }
}

/** What a body wears once dressed. */
export interface Dressing {
  worn: readonly WardrobeItem[];
  // The source that poses the body and the other sources; none with nothing worn
  leader?: WardrobeSource;
}

/**
 * Draws the body in `outfit`: of each source the nodes of its items worn, of the body what they
 * leave showing (`hiddenNodes`: nodes of the body switched off besides). A mesh of the body's
 * model that is no node of its shape (a prop it carries) is none of the wardrobe's and stays as
 * it is. The body and every source follow the leader by the shared joints; what hangs from a
 * source that follows a leading one is simulated.
 */
export function dressBody(
  dressed: DressedBody,
  outfit: Outfit,
  hiddenNodes: ReadonlySet<string> = new Set(),
): Dressing {
  const { body, model, shape } = dressed;
  const sources = [...dressed.sources.values()];
  const worn = sources.flatMap((source) => wornItems(source.items, outfit));

  for (const source of sources) {
    const nodes = new Map(
      worn
        .filter((item) => item.source === source.id)
        .flatMap((item) => drawnNodes(item, worn))
        .map((node) => [node.node, node]),
    );
    // What covers the body covers what lies over the body: of the items of other sources, a
    // source's own having been made to be worn together
    const others = worn.filter((item) => item.source !== source.id);
    const covered = others.length ? hiddenBody(shape, others) : undefined;
    const render = renderOf(source.entity);
    source.model.instances.forEach((_, instance) => {
      const name = nodeName(source.model, instance);
      const drawn = name === undefined ? undefined : nodes.get(name);
      render.setInstanceWorn(instance, drawn !== undefined);
      drawTriangles(
        source.entity,
        source.model,
        instance,
        drawn?.under && covered ? trianglesOver(drawn.under, covered) : undefined,
      );
    });
  }

  const replaced = new Set(worn.flatMap((item) => item.replaces ?? []));
  const showing = bodyTriangles(shape, hiddenBody(shape, worn), replaced);
  const whole = new Map(shape.nodes.map((node) => [node.node, node.triangles]));
  const bodyRender = renderOf(body);
  model.instances.forEach((_, instance) => {
    const name = nodeName(model, instance);
    if (name === undefined || !whole.has(name)) return;
    const kept = hiddenNodes.has(name) ? undefined : showing.get(name);
    bodyRender.setInstanceWorn(instance, kept !== undefined);
    drawTriangles(body, model, instance, kept?.length === whole.get(name) ? undefined : kept);
  });

  if (dressed.leadSlot === undefined) {
    for (const source of sources) follow(dressed, source.entity, body);
    return { worn };
  }
  const lead = worn.find((item) => item.slot === dressed.leadSlot) ?? worn[0];
  const leader = lead && dressed.sources.get(lead.source);
  for (const source of sources) {
    follow(dressed, source.entity, leader?.entity);
    // The leader's clips move its own chains
    const render = renderOf(source.entity);
    source.entity.getComponent<ClothComponent>(ClothComponent.componentName).enabled =
      source !== leader && [...source.hanging].some((i) => render.isInstanceVisible(i));
  }
  follow(dressed, body, leader?.entity);
  return { worn, leader };
}

/** Takes the sources off stage and draws the body whole again. */
export function undressBody(dressed: DressedBody): void {
  for (const source of dressed.sources.values()) dressed.world.removeEntity(source.entity);
  dressed.sources.clear();
  dressBody(dressed, {});
}
