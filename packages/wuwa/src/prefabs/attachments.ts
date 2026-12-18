import type { AnimatedModel } from '@animation/rig';
import { Mesh3DComponent } from '@ecs/components/physics/mesh/Mesh3DComponent';
import { Transform3DComponent } from '@ecs/components/physics/Transform3DComponent';
import { PoseSourceComponent } from '@ecs/components/rendering/PoseSourceComponent';
import { SkeletonComponent } from '@ecs/components/rendering/SkeletonComponent';
import { SocketComponent } from '@ecs/components/rendering/SocketComponent';
import { VisibilityParentComponent } from '@ecs/components/rendering/VisibilityParentComponent';
import { MeshRenderComponent } from '@ecs/components/rendering/render/MeshRenderComponent';
import type { Entity } from '@ecs/core/ecs/Entity';
import type { World } from '@ecs/core/ecs/World';
import { createSocketedModel } from '@ecs/entities/socketedModel';
import type { ByteSource } from '@renderer/assets/download';
import { AssetLoader } from '@renderer/webGPU/core/AssetLoader';
import { mat4 } from 'gl-matrix';
import type { WuwaAttachment, WuwaPreset } from '../formats/preset';
import { loadWuwaModel, readWuwaPreset } from './model';

/**
 * Where an attachment rides on its carrier: a node of the carrier's pose and the frame below it
 * (column-major), or, for one skinned to the carrier's skeleton, its model origin.
 */
export type WuwaAttachmentPlace = { skinned: false; node: number; local: mat4 } | { skinned: true };

/**
 * The place of `attachment` on a carrier of `preset` and `model`: on its socket (the socket's
 * bone and its TRS below it), else on its bone. A string says why it has none.
 */
export function wuwaAttachmentPlace(
  preset: WuwaPreset,
  model: AnimatedModel,
  attachment: WuwaAttachment,
): WuwaAttachmentPlace | string {
  if (attachment.skinned) return { skinned: true };
  const nodeOf = (name: string) => model.nodes?.findIndex((node) => node.name === name) ?? -1;
  if (attachment.socket !== undefined) {
    const socket = preset.sockets?.find((entry) => entry.name === attachment.socket);
    if (!socket) return `no socket ${attachment.socket}`;
    const node = nodeOf(socket.bone);
    if (node < 0) return `socket ${socket.name} hangs on ${socket.bone}, which the rig lacks`;
    const local = mat4.fromRotationTranslationScale(
      mat4.create(),
      socket.rotation,
      socket.translation,
      socket.scale,
    );
    return { skinned: false, node, local };
  }
  if (attachment.bone !== undefined) {
    const node = nodeOf(attachment.bone);
    if (node < 0) return `no bone ${attachment.bone}`;
    return { skinned: false, node, local: mat4.create() };
  }
  return 'neither skinned nor on a socket or bone';
}

export interface WuwaAttachmentLoad {
  world: World;
  // The character entity carrying it, and the preset and model it was loaded from
  host: Entity;
  preset: WuwaPreset;
  model: AnimatedModel;
  attachment: WuwaAttachment;
  // A file of the set by its path below the set's root, as for loadWuwaModel
  file: (path: string) => ByteSource | undefined;
  priority?: 'low' | 'normal' | 'high';
}

/** The asset an attachment's model is registered under: shared by every carrier of the file. */
export function wuwaAttachmentAssetId(attachment: WuwaAttachment): string {
  return `wuwa:${attachment.model}`;
}

/**
 * Loads an attachment's model through the wuwa material family and puts it on the carrier, drawn
 * with it: a rigid one on its socket or bone (SocketSystem), a skinned one at the carrier's origin
 * posed from the carrier's skeleton by joint name (PoseSourceComponent). The entity belongs to the
 * carrier, so removing the carrier removes it. It starts shown; MeshRenderComponent.visible
 * hides it.
 */
export async function attachWuwaModel(config: WuwaAttachmentLoad): Promise<Entity> {
  const { world, host, preset, attachment } = config;
  const place = wuwaAttachmentPlace(preset, config.model, attachment);
  if (typeof place === 'string') {
    throw new Error(`[wuwa] ${preset.character}: attachment ${attachment.id}: ${place}`);
  }
  const required = (path: string) => {
    const source = config.file(path);
    if (!source) throw new Error(`[wuwa] ${preset.character}: the set has no ${path}`);
    return source;
  };
  const own = attachment.preset ? await readWuwaPreset(required(attachment.preset)) : preset;
  const assetId = wuwaAttachmentAssetId(attachment);
  await loadWuwaModel({
    assetId,
    model: required(attachment.model),
    preset: own,
    file: config.file,
    priority: config.priority,
  });
  const label = `${host.getLabel() || preset.character}/${attachment.id}`;
  const entity = place.skinned
    ? skinnedAttachment(world, host, label, assetId)
    : createSocketedModel(world, {
        label,
        assetId,
        host: host.id,
        node: place.node,
        local: place.local,
        // A weapon rigged in itself (a bow's string) is posed from its own skeleton
        skinned: (AssetLoader.getAssetData<'gltf'>(assetId)?.skins?.length ?? 0) > 0,
      });
  entity.getComponent<MeshRenderComponent>(MeshRenderComponent.componentName).visible = true;
  return entity;
}

function skinnedAttachment(world: World, host: Entity, label: string, assetId: string): Entity {
  const entity = world.createEntity('object');
  entity.setLabel(label);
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
  entity.addComponent(world.createComponent(PoseSourceComponent, { source: host.id }));
  entity.addComponent(
    world.createComponent(SocketComponent, { host: host.id, local: mat4.create() }),
  );
  entity.addComponent(world.createComponent(VisibilityParentComponent, { parent: host.id }));
  entity.addComponent(world.createComponent(MeshRenderComponent, {}));
  world.addEntity(entity);
  return entity;
}
