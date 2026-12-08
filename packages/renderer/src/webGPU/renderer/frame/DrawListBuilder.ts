import { FrameData, InstanceBatch, ParticleBatch, RenderData } from '../../../frame/types';
import {
  HGRPMaterialDescriptor,
  HGRP_STENCIL_EYE_BIT,
  hgrpDrawListGateOn,
  hgrpFurPrepass,
  hgrpPermutationEnables,
  HGRPRenderPhase,
  hgrpRenderPhase,
  hgrpStencilRef,
  hgrpStencilRole,
} from '../../../material/hgrp';
import { vec3 } from 'gl-matrix';
import {
  particlePipelineKey,
  particlePipelineState,
  ParticlePipelineState,
} from '../../core/pipeline/particlePipeline';
import { materialFaceCulling } from '../../../material/types';
import { generateSemanticCacheKey, generateSemanticPipelineKey } from '../../core/pipeline/types';
import type { MaterialFamilies } from '../../core/materialFamily';
import { GeometryCacheItem } from '../../core/types';
import { sceneSettings } from '../sceneSettings';

/**
 * One sortable draw in the frame's ordered draw lists.
 *
 * Built by `buildDrawLists` with only the fields ordering needs; the GPU resource references
 * are filled in later, during each pass's async prepare phase, so that encoding can stay
 * fully synchronous. Ordering contract: docs/renderer-frame-contract.md.
 */
export interface DrawItem {
  /** The renderable this draw comes from. One renderable can appear in several lists. */
  renderable: RenderData;
  /**
   * Sort key standing in for pipeline identity. For the opaque/transparent walks it is the
   * semantic cache key, so equal keys are one pipeline and sort adjacent. Draws routed to a
   * pass-private stage carry that stage's fixed tag instead (`STAGE_TAG`): the stage builds
   * and binds its own pipeline, so the value is only a label.
   */
  pipelineKey: string;
  /** View-space distance for back-to-front ordering; 0 for lists that do not sort by depth. */
  viewDepth: number;
  /** `_TransparentSortPriority`: higher renders later (on top), between renderOrder and depth. */
  sortPriority?: number;
  /**
   * Stencil reference the draw runs with (the HGRP stencil groups, material/hgrp
   * hgrpStencilRef); undefined leaves the pass's current reference in place.
   */
  stencilRef?: number;
  /** Resolved in the prepare phase — see the interface note. */
  pipeline?: GPURenderPipeline;
  /** Resolved in the prepare phase — see the interface note. */
  geometry?: GeometryCacheItem;
}

/**
 * One particle batch's instanced draw (FrameData.particles), sorted into the transparent list
 * with the blend meshes. Its order keys mirror a mesh item's — `order` stands where a mesh's
 * renderOrder does — so the transparent comparator reads both kinds alike.
 */
export interface ParticleDrawItem {
  particle: ParticleBatch;
  pipelineState: ParticlePipelineState;
  /** particlePipelineKey: the particle stage's pipeline cache key. */
  pipelineKey: string;
  /** The batch's sortingOrder. */
  order: number;
  sortPriority: number;
  /** View-space distance of the batch center plus its sortingFudge. */
  viewDepth: number;
  /** As a mesh item's (DrawItem.stencilRef). */
  stencilRef?: number;
  /** Resolved in the prepare phase (ParticleStage.prepare). */
  pipeline?: GPURenderPipeline;
  shape?: GeometryCacheItem;
  instanceBuffer?: GPUBuffer;
  transform?: GPUBindGroup;
}

/**
 * One instance batch's draw (FrameData.instances), encoded after the opaque walk by the
 * instance stage.
 */
export interface InstanceDrawItem {
  batch: InstanceBatch;
  /** The instance stage's pipeline cache key. */
  pipelineKey: string;
  /** Resolved in the prepare phase (InstanceStage.prepare). */
  pipeline?: GPURenderPipeline;
  geometry?: GeometryCacheItem;
  instanceBuffer?: GPUBuffer;
  /** A stream batch's indirect draw. */
  indirect?: { buffer: GPUBuffer; offset: number };
  transform?: GPUBindGroup;
}

export type TransparentDrawItem = DrawItem | ParticleDrawItem;

export function isParticleDraw(item: TransparentDrawItem): item is ParticleDrawItem {
  return 'particle' in item;
}

/**
 * The frame's draws, split by the order ForwardPass has to encode them in.
 *
 * A renderable lands in exactly one of `opaque` / `transparent` / `eyeOverlay` (its main
 * draw), and may additionally appear in the hull and under-brow lists, which re-draw the same
 * geometry with a different pipeline.
 */
export interface DrawLists {
  /**
   * The opaque fur's strand-coverage pre-draws (see HGRPFurPrepassStage), encoded before the
   * opaque walk: the fur's main draw there tests Equal against the depth they leave.
   */
  furPrepass: DrawItem[];
  /**
   * Main draws of every non-blend material, encoded first. Sorted by renderOrder, then by the
   * HGRP stencil group (see `stencilOrder`), then by state-change cost, since depth testing
   * makes the order otherwise free.
   */
  opaque: DrawItem[];
  /**
   * The instance batches, encoded right after the opaque walk with which they share the depth
   * test. Sorted by pipeline, then material, then geometry.
   */
  instanced: InstanceDrawItem[];
  /**
   * Main draws of every blend material, encoded after the opaque walk and the stages that
   * depend on opaque depth. Sorted strictly back-to-front — blending correctness outranks
   * state dedup. Every particle batch draws here too, in the same order (Unity's transparent
   * queue: sorting order, then render-queue priority, then distance).
   */
  transparent: TransparentDrawItem[];
  /**
   * The distortion shaders' draws (material/hgrp hgrpRenderPhase), encoded after everything
   * the transparent walk and its hulls drew, in a pass of their own over a copy of the scene
   * color they sample. Sorted like `transparent`.
   */
  distortion: TransparentDrawItem[];
  /**
   * Blend draws of the materials that set _RenderTransparentAfterDistortion, encoded after
   * `distortion`, over the distorted image. Sorted like `transparent`.
   */
  afterDistortion: TransparentDrawItem[];
  /**
   * Inverted-hull outline draws of the non-blend materials with `_EnableOutline`, encoded
   * right after the opaque walk. One pipeline per distinct `_OutlineZTest`
   * (see HGRPOutlineStage).
   *
   * The hull is meant to show only in the silhouette ring, and what rejects it everywhere
   * else is the object's OWN depth — which is why the list is split by walk rather than
   * being one list encoded at one point.
   */
  outline: DrawItem[];
  /**
   * Inverted-hull outline draws of the blend materials with `_EnableOutline`, encoded after
   * the transparent walk for the reason above: encoded any earlier, the shell would pass the
   * depth test across the whole silhouette and fill it with outline color instead of ringing
   * it. What puts a blend material's depth in the buffer in time is its own ZWrite state
   * (`_ZWrite`), which every material reaching this list carries.
   */
  transparentOutline: DrawItem[];
  /**
   * Iris draws, encoded after the opaque walk with a depth-biased projection
   * (see HGRPEyeOverlayStage) instead of taking part in the opaque walk at all.
   *
   * Membership is the descriptor's declared `eyeLayer` within the `_PreZStencilRefOption`
   * show-through group; the brow shares that group but stays an ordinary opaque draw. The
   * 36 group (cloth/hair) is a different system.
   */
  eyeOverlay: DrawItem[];
  /**
   * The hair strands inside the brow cut-out, re-drawn right after the opaque walk with the
   * hair stencil yield (see HGRPHairUnderBrowStage): the hair whose permutation enables
   * browThrough (`_DrawUnderBrow` with its sw_M mask present). The hair's main draw in `opaque`
   * leaves those strands out.
   */
  hairUnderBrow: DrawItem[];
}

/**
 * `pipelineKey` of a draw routed to a pass-private stage. The stage owns its pipeline, so
 * these are labels for debugging and for keeping the field non-empty, not cache keys.
 */
const STAGE_TAG = {
  furPrepass: 'hgrp_fur_prepass',
  outline: 'hgrp_outline',
  eyeOverlay: 'hgrp_eye_overlay',
  hairUnderBrow: 'hgrp_hair_under_brow',
} as const;

// Plain code-unit comparison: sort keys are opaque cache ids, locale rules must not apply.
function compareKeys(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Cheapest encode order for draws whose visual result does not depend on order: group the
 * draws that share a material, then those that share geometry, so the encode walk re-binds
 * as rarely as possible. Every list but `transparent` uses it.
 */
function byStateCost(a: DrawItem, b: DrawItem): number {
  return (
    compareKeys(a.renderable.materialKey, b.renderable.materialKey) ||
    compareKeys(a.renderable.geometryId, b.renderable.geometryId)
  );
}

/**
 * Position of an opaque draw in the HGRP stencil choreography (material/hgrp hgrpStencilRole,
 * in PreGBuffer order): the eye group stamps first (0), so that everything else (1)
 * restamps its own pixels wherever it is in front of a brow; the under-brow hair strands, which
 * skip every pixel still carrying the eye bit, are a separate stage after the walk.
 */
function stencilOrder(item: DrawItem): number {
  const material = hgrpMaterialOf(item.renderable);
  if (!material || hgrpStencilRole(material) !== 'stamp') {
    return 1;
  }
  return (hgrpStencilRef(material) & HGRP_STENCIL_EYE_BIT) !== 0 ? 0 : 1;
}

const scratchBoundsCenter = vec3.create();

/**
 * View-space distance of the geometry bounds center, for transparent draw ordering
 */
function computeViewDepth(renderable: RenderData, viewMatrix: Float32Array): number {
  const { min, max } = renderable.geometryData.bounds;
  vec3.set(
    scratchBoundsCenter,
    (min[0] + max[0]) / 2,
    (min[1] + max[1]) / 2,
    (min[2] + max[2]) / 2,
  );
  vec3.transformMat4(scratchBoundsCenter, scratchBoundsCenter, renderable.worldMatrix);
  vec3.transformMat4(scratchBoundsCenter, scratchBoundsCenter, viewMatrix);
  // Camera looks down -Z in view space, so distance in front of the camera is -z
  return -scratchBoundsCenter[2];
}

// A mesh's renderOrder and a batch's sortingOrder are the same key: Unity's sortingOrder,
// which ranks ahead of the render queue and the distance.
function transparentOrder(item: TransparentDrawItem): number {
  return isParticleDraw(item) ? item.order : item.renderable.renderOrder;
}

/**
 * A batch's transparent draw. Unity applies sortingFudge as a bias on the camera distance, not
 * as a key of its own: a lower fudge reads as nearer, so the batch draws later, over what it
 * overlaps.
 */
function particleDraw(
  batch: ParticleBatch,
  viewMatrix: Float32Array,
  idle: boolean,
  families: MaterialFamilies,
): ParticleDrawItem | null {
  const material = batch.material.materialType === 'hgrp' ? batch.material : undefined;
  if ((batch.count === 0 && !idle) || material?.enabled === false) {
    return null;
  }
  vec3.set(scratchBoundsCenter, batch.center[0], batch.center[1], batch.center[2]);
  vec3.transformMat4(scratchBoundsCenter, scratchBoundsCenter, viewMatrix);
  const pipelineState = particlePipelineState(batch, families);
  return {
    particle: batch,
    pipelineState,
    pipelineKey: particlePipelineKey(pipelineState),
    order: batch.sortingOrder,
    sortPriority: material?.floats._TransparentSortPriority ?? 0,
    viewDepth: -scratchBoundsCenter[2] + batch.sortingFudge,
    stencilRef: drawStencilRef(material),
  };
}

function instanceDraw(batch: InstanceBatch): InstanceDrawItem {
  return { batch, pipelineKey: instancePipelineKey(batch) };
}

/** What separates two instance pipelines: the material family, ghost or solid, and the face culling. */
export function instancePipelineKey(batch: InstanceBatch): string {
  const ghost = batch.ghost ? '|ghost' : '';
  return `instanced|${batch.material.materialType}${ghost}|${materialFaceCulling(batch.material)}`;
}

// The solid batches, then the blended ones over them: belts, the icons riding over them, then
// ghosts
const INSTANCE_LAYER = { gltf: 0, flow: 1, icon: 2 } as const;
function instanceLayer(batch: InstanceBatch): number {
  return batch.ghost ? 3 : INSTANCE_LAYER[batch.material.materialType];
}

/** The stencil reference of a draw of this material; undefined where it reads no stencil. */
function drawStencilRef(material: HGRPMaterialDescriptor | undefined): number | undefined {
  return material && hgrpStencilRole(material) !== 'none' ? hgrpStencilRef(material) : undefined;
}

/** The HGRP descriptor behind a renderable, or undefined for every other material family. */
function hgrpMaterialOf(renderable: RenderData): HGRPMaterialDescriptor | undefined {
  return renderable.material.materialType === 'hgrp'
    ? (renderable.material as HGRPMaterialDescriptor)
    : undefined;
}

/** A draw that a pass-private stage encodes: fixed tag, no depth ordering. */
function stageDraw(renderable: RenderData, tag: string): DrawItem {
  return { renderable, pipelineKey: tag, viewDepth: 0 };
}

/**
 * Build the frame's ordered draw lists. Routing (which lists a renderable joins) and ordering
 * (how each list is sorted) are kept apart on purpose: the first is material semantics, the
 * second is a property of the pass that encodes the list.
 */
// The OverlayShadow shells (hair shadow on the forehead, eye-white shadow under the lid)
function isShadowShell(renderable: RenderData): boolean {
  return (
    renderable.material.materialType === 'hgrp' &&
    (renderable.material as HGRPMaterialDescriptor).variant === 'CharacterNPR_OverlayShadow'
  );
}

export interface DrawListOptions {
  /**
   * Keep the particle and instance batches with nothing in them. They draw nothing this frame;
   * a preload wants them, since their pipelines are what the frame they first fill in needs.
   */
  idleBatches?: boolean;
}

export function buildDrawLists(
  frameData: FrameData,
  families: MaterialFamilies,
  options: DrawListOptions = {},
): DrawLists {
  const lists: DrawLists = {
    furPrepass: [],
    opaque: [],
    instanced: [],
    transparent: [],
    distortion: [],
    afterDistortion: [],
    outline: [],
    transparentOutline: [],
    eyeOverlay: [],
    hairUnderBrow: [],
  };
  const viewMatrix = frameData.scene.camera.viewMatrix;

  const hideShells = sceneSettings.debugView.hideShadowShells;
  for (const renderable of frameData.renderables) {
    if (hideShells && isShadowShell(renderable)) continue;
    route(renderable, lists, viewMatrix, families);
  }
  for (const batch of frameData.particles) {
    const item = particleDraw(batch, viewMatrix, options.idleBatches ?? false, families);
    if (item) {
      const material = batch.material.materialType === 'hgrp' ? batch.material : undefined;
      phaseList(lists, material ? hgrpRenderPhase(material) : 'main').push(item);
    }
  }

  for (const batch of frameData.instances) {
    const empty = batch.records.kind === 'upload' && batch.records.count === 0;
    if (!empty || options.idleBatches) lists.instanced.push(instanceDraw(batch));
  }

  lists.opaque.sort(
    (a, b) =>
      a.renderable.renderOrder - b.renderable.renderOrder ||
      stencilOrder(a) - stencilOrder(b) ||
      compareKeys(a.pipelineKey, b.pipelineKey) ||
      byStateCost(a, b),
  );
  lists.instanced.sort(
    (a, b) =>
      instanceLayer(a.batch) - instanceLayer(b.batch) ||
      compareKeys(a.pipelineKey, b.pipelineKey) ||
      compareKeys(a.batch.materialKey, b.batch.materialKey) ||
      compareKeys(a.batch.geometryId, b.batch.geometryId),
  );
  lists.transparent.sort(byTransparentOrder);
  lists.distortion.sort(byTransparentOrder);
  lists.afterDistortion.sort(byTransparentOrder);
  // The hulls write depth and test against it, so overlapping shells resolve correctly
  // whatever order they are encoded in — state cost is the only thing left to optimize.
  lists.furPrepass.sort(byStateCost);
  lists.outline.sort(byStateCost);
  lists.transparentOutline.sort(byStateCost);
  lists.eyeOverlay.sort(byStateCost);
  lists.hairUnderBrow.sort(byStateCost);

  return lists;
}

// Unity's transparent queue order: sorting order, then render-queue priority, then back to front.
function byTransparentOrder(a: TransparentDrawItem, b: TransparentDrawItem): number {
  return (
    transparentOrder(a) - transparentOrder(b) ||
    (a.sortPriority ?? 0) - (b.sortPriority ?? 0) ||
    b.viewDepth - a.viewDepth
  );
}

/** The depth-sorted list a draw of the given render phase joins. */
function phaseList(lists: DrawLists, phase: HGRPRenderPhase): TransparentDrawItem[] {
  switch (phase) {
    case 'distortion':
      return lists.distortion;
    case 'afterDistortion':
      return lists.afterDistortion;
    case 'main':
      return lists.transparent;
  }
}

/** Which lists one renderable joins. */
function route(
  renderable: RenderData,
  lists: DrawLists,
  viewMatrix: Float32Array,
  families: MaterialFamilies,
): void {
  const material = hgrpMaterialOf(renderable);

  // An optional material layer this character has not unlocked (HGRPCharacterFlags) draws
  // nowhere at all.
  if (material?.enabled === false) {
    return;
  }

  // The iris leaves the opaque walk entirely rather than joining it as well.
  if (material?.eyeLayer === 'iris' && material.floats._PreZStencilRefOption !== undefined) {
    lists.eyeOverlay.push(stageDraw(renderable, STAGE_TAG.eyeOverlay));
    return;
  }

  const isBlend = renderable.material.alphaMode === 'blend';

  // The outline gate decides whether a material outlines at all — read through the contract,
  // which knows which variants' shaders have the pass (an effect material keeps the property
  // without the pass). Which of the two hull lists it joins is a separate question about depth
  // availability, not about outlining. Gating this on the opaque branch silently dropped every
  // blend material's outline.
  if (material && hgrpDrawListGateOn(material, 'outline')) {
    (isBlend ? lists.transparentOutline : lists.outline).push(
      stageDraw(renderable, STAGE_TAG.outline),
    );
  }

  const semanticKey = generateSemanticPipelineKey(
    renderable.material,
    renderable.geometryData,
    {},
    families.of(renderable.material.materialType),
  );
  const item: DrawItem = {
    renderable,
    pipelineKey: generateSemanticCacheKey(semanticKey),
    viewDepth: 0,
    stencilRef: drawStencilRef(material),
  };

  const phase = material ? hgrpRenderPhase(material) : 'main';
  if (isBlend || phase !== 'main') {
    item.viewDepth = computeViewDepth(renderable, viewMatrix);
    item.sortPriority = material?.floats._TransparentSortPriority ?? 0;
    phaseList(lists, phase).push(item);
    return;
  }

  lists.opaque.push(item);

  if (material && hgrpFurPrepass(material)) {
    lists.furPrepass.push(stageDraw(renderable, STAGE_TAG.furPrepass));
  }

  if (material && hgrpPermutationEnables(material.permutation, 'browThrough')) {
    lists.hairUnderBrow.push(stageDraw(renderable, STAGE_TAG.hairUnderBrow));
  }
}
