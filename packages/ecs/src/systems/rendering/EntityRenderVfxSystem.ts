import { Transform3DComponent } from '../../components/physics/Transform3DComponent';
import {
  EntityRenderVfxComponent,
  EntityRenderVfxContribution,
} from '../../components/rendering/EntityRenderVfxComponent';
import { SkeletonComponent } from '../../components/rendering/SkeletonComponent';
import { WebGPU3DRenderComponent } from '../../components/rendering/render/WebGPU3DRenderComponent';
import { SystemPriorities } from '../../constants/systemPriorities';
import { Entity } from '../../core/ecs/Entity';
import { System } from '../../core/ecs/System';
import {
  ENTITY_VFX_RENDERER_MASK_ALL,
  ENTITY_VFX_RENDERER_NORMAL,
} from '@renderer/assets/vfx/entityTypes';
import type { GLTFModel } from '@renderer/assets/GltfModel';
import type { RenderEntityVfx } from '@renderer/frame/types';
import { mat4, vec3 } from 'gl-matrix';
import { gltfInstanceWorldMatrix, resolveGLTFModel } from '../animation/skeletonModel';
import { EntityVfxEvent, EntityVfxPlayback, resolvePlayback } from './entityVfx/playback';
import {
  additiveWrites,
  cutoffFrame,
  dissolveWrites,
  emptyWrites,
  MaterialWrites,
  mergeWrites,
  setParamsWrites,
  WorldBounds,
} from './entityVfx/writes';

/** EntityRenderHelper._GetRenderersOfRendererMask: whether `mask` selects a renderer type. */
export function rendererMaskSelects(mask: number, rendererType: number): boolean {
  return mask === ENTITY_VFX_RENDERER_MASK_ALL || (mask | (1 << rendererType)) === mask;
}

/** The renderer type of an entity's glTF mesh instance. */
export function instanceRendererType(vfx: EntityRenderVfxComponent, instance: number): number {
  return vfx.rendererTypes[instance] ?? ENTITY_VFX_RENDERER_NORMAL;
}

/**
 * The entity render VFX on a draw of one of the entity's mesh instances: the effects of the
 * instance's helper whose renderer mask selects it, their overrides merged in play order (a
 * later write wins), their overlays in that order.
 */
export function instanceEntityVfx(
  vfx: EntityRenderVfxComponent,
  instanceIndex: number,
): Omit<RenderEntityVfx, 'key'> | undefined {
  const rendererType = instanceRendererType(vfx, instanceIndex);
  const helper = vfx.helperOf(instanceIndex);
  const selected = vfx.contributions.filter(
    (c) => c.helper === helper && rendererMaskSelects(c.rendererMask, rendererType),
  );
  if (selected.length === 0) return undefined;
  let override: MaterialWrites | undefined;
  for (const c of selected) {
    if (!c.override) continue;
    override ??= emptyWrites();
    mergeWrites(override, c.override);
  }
  return { override, overlays: selected.flatMap((c) => (c.overlay ? [c.overlay] : [])) };
}

/**
 * Evaluates every entity's render VFX for the frame: advances its clock, folds its play / stop
 * calls into what is playing, and turns each playing effect into the material state its draws
 * get. Runs after the pose and the sockets have placed the frame's transforms (the cutoff plane
 * follows the renderers' bounds) and before WebGPURenderSystem extracts the draws.
 */
export class EntityRenderVfxSystem extends System {
  private readonly instanceWorld = mat4.create();
  private readonly corner = vec3.create();

  constructor() {
    super('EntityRenderVfxSystem', SystemPriorities.ENTITY_VFX, 'render');
  }

  update(deltaTime: number): void {
    for (const entity of this.world.getEntitiesWithComponents([EntityRenderVfxComponent])) {
      const vfx = entity.getComponent<EntityRenderVfxComponent>(
        EntityRenderVfxComponent.componentName,
      );
      vfx.time = this.clockTime(vfx, deltaTime);
      vfx.contributions = this.contributions(entity, vfx);
    }
  }

  private clockTime(vfx: EntityRenderVfxComponent, deltaTime: number): number {
    if (vfx.clock.kind === 'free') {
      if (!vfx.clock.paused) vfx.elapsed += deltaTime;
      return vfx.elapsed;
    }
    const host = this.world.getEntityById(vfx.clock.host);
    // Without its host the effects hold where they are
    return host?.hasComponent(SkeletonComponent.componentName)
      ? host.getComponent<SkeletonComponent>(SkeletonComponent.componentName).elapsed
      : vfx.time;
  }

  private contributions(
    entity: Entity,
    vfx: EntityRenderVfxComponent,
  ): EntityRenderVfxContribution[] {
    const playing = this.playing(vfx);
    const model = resolveGLTFModel(entity);
    if (
      playing.length === 0 ||
      !model ||
      !entity.hasComponent(Transform3DComponent.componentName)
    ) {
      return [];
    }
    const world = entity
      .getComponent<Transform3DComponent>(Transform3DComponent.componentName)
      .getWorldMatrix() as mat4;

    const out: EntityRenderVfxContribution[] = [];
    for (const { helper, playback } of playing) {
      const asset = vfx.effects.get(playback.name)!;
      const { effect } = playback;
      const cutoff = effect.cutoff
        ? cutoffFrame(
            effect.cutoff,
            world,
            this.bounds(entity, vfx, model, world, helper, effect.rendererMask),
          )
        : undefined;
      if (effect.kind === 'dissolve') {
        const p = playback as EntityVfxPlayback & { effect: typeof effect };
        out.push({
          name: playback.name,
          helper,
          rendererMask: effect.rendererMask,
          override: dissolveWrites(p, vfx.time, cutoff, asset.dissolveTexture),
        });
      } else if (effect.kind === 'setParams') {
        const p = playback as EntityVfxPlayback & { effect: typeof effect };
        const { masked, everyRenderer } = setParamsWrites(p, vfx.time);
        const parts: [number, MaterialWrites][] = [
          [effect.rendererMask, masked],
          [ENTITY_VFX_RENDERER_MASK_ALL, everyRenderer],
        ];
        for (const [rendererMask, override] of parts) {
          if (Object.keys(override.vectors).length + Object.keys(override.floats).length === 0) {
            continue;
          }
          out.push({ name: playback.name, helper, rendererMask, override });
        }
      } else if (asset.overlay) {
        const p = playback as EntityVfxPlayback & { effect: typeof effect };
        out.push({
          name: playback.name,
          helper,
          rendererMask: effect.rendererMask,
          overlay: { ...asset.overlay, override: additiveWrites(p, vfx.time, cutoff) },
        });
      }
    }
    return out;
  }

  // Each helper folds the calls made to it: its own state machine over its own effects
  private playing(
    vfx: EntityRenderVfxComponent,
  ): { helper: number; playback: EntityVfxPlayback }[] {
    const byHelper = new Map<number, EntityVfxEvent[]>();
    for (const event of [...vfx.events, ...vfx.timeline]) {
      const calls = byHelper.get(event.helper);
      if (calls) calls.push(event);
      else byHelper.set(event.helper, [event]);
    }
    return [...byHelper].flatMap(([helper, calls]) =>
      resolvePlayback((name) => vfx.effects.get(name)?.effect, calls, vfx.time)
        .filter(({ effect }) => vfx.priorityFilter === 0 || effect.priority >= vfx.priorityFilter)
        .map((playback) => ({ helper, playback })),
    );
  }

  // GetRendererBounds: the world bounds of the helper's renderers the effect applies to
  private bounds(
    entity: Entity,
    vfx: EntityRenderVfxComponent,
    model: GLTFModel,
    world: mat4,
    helper: number,
    rendererMask: number,
  ): WorldBounds {
    const render = entity.hasComponent(WebGPU3DRenderComponent.componentName)
      ? entity.getComponent<WebGPU3DRenderComponent>(WebGPU3DRenderComponent.componentName)
      : undefined;
    const skeleton = entity.hasComponent(SkeletonComponent.componentName)
      ? entity.getComponent<SkeletonComponent>(SkeletonComponent.componentName)
      : undefined;
    const min = vec3.fromValues(Infinity, Infinity, Infinity);
    const max = vec3.fromValues(-Infinity, -Infinity, -Infinity);
    model.instances.forEach((instance, index) => {
      if (render && !render.isInstanceVisible(index)) return;
      if (skeleton && !skeleton.isNodeActive(instance.node)) return;
      if (vfx.helperOf(index) !== helper) return;
      if (!rendererMaskSelects(rendererMask, instanceRendererType(vfx, index))) return;
      const m = gltfInstanceWorldMatrix(this.instanceWorld, world, instance, skeleton);
      for (const { geometry } of model.meshes[instance.meshIndex].primitives) {
        const b = geometry.bounds;
        for (let c = 0; c < 8; c++) {
          vec3.set(
            this.corner,
            (c & 1 ? b.max : b.min)[0],
            (c & 2 ? b.max : b.min)[1],
            (c & 4 ? b.max : b.min)[2],
          );
          vec3.transformMat4(this.corner, this.corner, m);
          vec3.min(min, min, this.corner);
          vec3.max(max, max, this.corner);
        }
      }
    });
    return { min, max };
  }
}
