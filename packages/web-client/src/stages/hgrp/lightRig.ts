import { SystemPriorities } from '@ecs/constants/systemPriorities';
import { System } from '@ecs/core/ecs/System';
import { Transform3DComponent } from '@ecs/components/physics/Transform3DComponent';
import { SkeletonComponent } from '@ecs/components/rendering/SkeletonComponent';
import type { GLTFModel } from '@renderer/assets/GltfModel';
import { gltfNodePaths } from '@renderer/assets/gltfAnimations';
import { SceneLight, sceneLights } from '@renderer/webGPU/renderer/sceneLights';
import { mat3, mat4, quat, vec3 } from 'gl-matrix';

import { HGRPStageCharacter, hgrpStage } from './characters';

// The per-character light rig: `lighting.json` next to the model is the character's Character
// Info light prefab as the game ships it, copied through by the converter. The engine reads it
// here — the rig is a stage concern, the way the roster and the placement are — and feeds the
// renderer's world-space light list every render tick, so a light follows its character when
// the placement, the global scale, the roster or the pose changes.
//
// How the game drives the prefab (export README "Lighting", from PhaseCharInfo and
// HGAdditionalLightGroupController): its six groups are six complete setups, one per Character
// Info page, and only the page's group is lit. A page change fades the previous group's alpha
// 1 -> 0 and the new one's 0 -> 1 over a second; the controller scales each member's intensity
// and fog alpha by that alpha, while a light under the group that the controller does not list
// switches with the group unfaded. Followers re-place their light from a node of the model every
// frame. `m_lightNPRData` is the light's parameter row for its type, verified against the named
// HGRP fields over all 1634 lights of the roster (workbook 2026-09-11).

interface HGRPRigLight {
  // Unity Light.type: 0 spot, 2 point (the rig has no others)
  type: number;
  enabled: boolean;
  color: [number, number, number, number];
  intensity: number;
  range: number;
  spotAngle: number;
  innerSpotAngle: number;
  specularIntensity: number;
  name: string;
  transform: {
    position: [number, number, number];
    rotation: [number, number, number, number];
    scale: [number, number, number];
  };
  hgrp: {
    m_lightNPRType: number;
    m_lightNPRData: { x: number; y: number; z: number; w: number };
    m_falloffExponent: number;
    m_LightCharacterOnly: number;
  };
  // CharInfoLightFollower, verbatim
  follower?: {
    // 0 FollowWithFixedOffset: node position + world offset; 1 FollowWithParent: node position
    // + node rotation x localPosition, light rotation = node rotation x localRotationEuler
    followType: number;
    // 0 BIP001, 1 HEAD_LOCAL (followAnchors.nodes)
    followableNodeType: number;
    positionOffset: { x: number; y: number; z: number };
    localPosition: { x: number; y: number; z: number };
    localRotationEuler: { x: number; y: number; z: number };
  };
}

interface HGRPRigGroup {
  name: string;
  members: { light: number | null; intensity: number; fogAlpha: number }[];
  uncontrolled: number[];
}

interface HGRPLightRigFile {
  schemaVersion: number;
  character: string;
  // Character Info page postfix -> group name
  states: Record<string, string>;
  groups: HGRPRigGroup[];
  lights: HGRPRigLight[];
  followAnchors?: { nodes: Record<string, string> };
}

// The converter's lighting.binding.json: per follower anchor, the fixed rotation from the node's
// FBX frame to its glb frame (scripts/hgrp/convert.mjs writeLighting)
interface HGRPLightRigBinding {
  anchors: Record<string, { path: string; frame: { rotation: [number, number, number, number] } }>;
}

const ANCHOR_KEYS = ['BIP001', 'HEAD_LOCAL'] as const;

interface RigAnchor {
  node: number;
  // glb frame -> FBX frame, applied on the right of the posed node's world rotation
  inverseFrame: quat;
}

// A follower in the model's space (Unity's x mirrored, like everything the export writes)
interface RigFollower {
  anchor: RigAnchor;
  withRotation: boolean;
  offset: vec3;
  localRotation: quat;
}

// A light of one character's rig, in the character's MODEL space: Unity's x mirrored (the
// export's handedness convention — the FBX world is Unity's mirrored in x, so the glb's is too)
// and the rig's ground origin moved onto the model's feet. `position` / `direction` are the
// prefab's own; a follower replaces them every frame.
interface RigLight {
  position: vec3;
  direction: vec3;
  // Linear color, before any intensity
  color: [number, number, number];
  range: number;
  falloffExponent: number;
  cosOuterAngle: number;
  spotAngleScale: number;
  isSpot: boolean;
  nprType: number;
  nprParams: [number, number, number, number];
  specularIntensity: number;
  follower?: RigFollower;
}

interface RigMember {
  light: RigLight;
  intensity: number;
  fogAlpha: number;
  // Uncontrolled lights keep their own intensity whatever the group alpha
  faded: boolean;
}

interface Rig {
  states: Record<string, string>;
  groups: Map<string, RigMember[]>;
  // Group name -> current alpha; a group absent from the map is dark
  alpha: Map<string, number>;
  // The group the page lights, and the one fading out behind it
  target: string | undefined;
}

// The character shader skips this type outright (b451: `_2634 == 16u` continues), so it never
// reaches the buffer. It is the scene's floor light, not a character light.
const NPR_TYPE_SCENE = 16;
const NPR_TYPE_FOG = 4;

// PhaseCharInfo's group tween
const FADE_SECONDS = 1;

// The Character Info pages that have a group, in the game's tab order (states keys)
export const HGRP_LIGHT_PAGES = [
  'overview',
  'weapon',
  'equip',
  'skill',
  'document',
  'upgrade',
] as const;
export type HGRPLightPage = (typeof HGRP_LIGHT_PAGES)[number];

const rigs = new Map<string, Rig>();

export const hgrpLightRig = {
  // What the panel reports: how many lights the loaded rigs hold in total
  loaded: 0,
  // The page every character's rig is lit for; Character Info opens on the overview, which
  // the formation screens share
  page: 'overview' as HGRPLightPage,
};

/**
 * Light every rig for `page`. With `fade` the groups cross-fade over the tween, as a page change
 * does in game; without, the page's group is lit at once, as when Character Info opens on it.
 */
export function setHGRPLightPage(
  page: HGRPLightPage,
  { fade = true }: { fade?: boolean } = {},
): void {
  hgrpLightRig.page = page;
  if (fade) return;
  for (const rig of rigs.values()) rig.target = undefined;
}

// Unity serializes a light's color as authored (gamma); HDRP-derived pipelines multiply the
// LINEAR color by the intensity into the light buffer, so decode here. The rig's colors are
// near-white tints, except the warm point lights where the difference is visible.
function srgbToLinear(c: number): number {
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

// Unity's Quaternion.Euler: Z, then X, then Y, all about the parent axes
function unityEuler(out: quat, x: number, y: number, z: number): quat {
  const qx = quat.setAxisAngle(quat.create(), [1, 0, 0], (x * Math.PI) / 180);
  const qy = quat.setAxisAngle(quat.create(), [0, 1, 0], (y * Math.PI) / 180);
  const qz = quat.setAxisAngle(quat.create(), [0, 0, 1], (z * Math.PI) / 180);
  quat.multiply(out, qy, qx);
  return quat.multiply(out, out, qz);
}

// A Unity rotation in the x-mirrored space: M R M with M = diag(-1, 1, 1)
function mirrorRotation(q: quat): quat {
  return quat.set(q, q[0], -q[1], -q[2], q[3]);
}

function parseAnchors(
  file: HGRPLightRigFile,
  binding: HGRPLightRigBinding | undefined,
  model: GLTFModel,
  label: string,
): Map<number, RigAnchor> {
  const anchors = new Map<number, RigAnchor>();
  if (!file.followAnchors) return anchors;
  if (!binding) {
    throw new Error(`${label}: lighting.json has follower anchors but no lighting.binding.json`);
  }
  const paths = gltfNodePaths(model.nodes ?? [], model.roots ?? []);
  ANCHOR_KEYS.forEach((key, followableNodeType) => {
    const entry = binding.anchors[key];
    const path = file.followAnchors?.nodes[key];
    if (!entry || entry.path !== path) {
      throw new Error(`${label}: light follower anchor ${key} is not bound to ${path}`);
    }
    const node = paths.get(path);
    if (node === undefined) throw new Error(`${label}: the model has no node ${path}`);
    const inverseFrame = quat.invert(quat.create(), entry.frame.rotation as unknown as quat);
    anchors.set(followableNodeType, { node, inverseFrame });
  });
  return anchors;
}

function parseLight(
  light: HGRPRigLight,
  groundOrigin: readonly [number, number, number],
  anchors: Map<number, RigAnchor>,
  label: string,
): RigLight {
  const [px, py, pz] = light.transform.position;
  const [qx, qy, qz, qw] = light.transform.rotation;
  // Unity's forward (0, 0, 1) turned by the light's rotation, then mirrored in x with the
  // position — a mirror negates the x of a direction as well.
  const forward: vec3 = [
    -(2 * (qx * qz + qw * qy)),
    2 * (qy * qz - qw * qx),
    1 - 2 * (qx * qx + qy * qy),
  ];
  const cosOuter = Math.cos((light.spotAngle * Math.PI) / 360);
  const cosInner = Math.cos((light.innerSpotAngle * Math.PI) / 360);
  let follower: RigFollower | undefined;
  if (light.follower) {
    const { followType, followableNodeType, positionOffset, localPosition, localRotationEuler } =
      light.follower;
    const anchor = anchors.get(followableNodeType);
    if (!anchor) throw new Error(`${label}: ${light.name} follows an unbound node`);
    const withRotation = followType === 1;
    const offset = withRotation ? localPosition : positionOffset;
    const { x, y, z } = localRotationEuler;
    follower = {
      anchor,
      withRotation,
      offset: [-offset.x, offset.y, offset.z],
      localRotation: mirrorRotation(unityEuler(quat.create(), x, y, z)),
    };
  }
  return {
    position: [groundOrigin[0] - px, groundOrigin[1] + py, groundOrigin[2] + pz],
    direction: vec3.normalize(forward, forward),
    color: [
      srgbToLinear(light.color[0]),
      srgbToLinear(light.color[1]),
      srgbToLinear(light.color[2]),
    ],
    range: light.range,
    falloffExponent: light.hgrp.m_falloffExponent,
    cosOuterAngle: cosOuter,
    spotAngleScale: 1 / Math.max(cosInner - cosOuter, 1e-4),
    isSpot: light.type === 0,
    nprType: light.hgrp.m_lightNPRType,
    nprParams: [
      light.hgrp.m_lightNPRData.x,
      light.hgrp.m_lightNPRData.y,
      light.hgrp.m_lightNPRData.z,
      light.hgrp.m_lightNPRData.w,
    ],
    specularIntensity: light.specularIntensity,
    follower,
  };
}

function parseRig(
  file: HGRPLightRigFile,
  binding: HGRPLightRigBinding | undefined,
  model: GLTFModel,
  groundOrigin: readonly [number, number, number],
  label: string,
): Rig {
  if (file.schemaVersion !== 2) {
    throw new Error(`${label}: lighting.json schemaVersion ${file.schemaVersion}, expected 2`);
  }
  const anchors = parseAnchors(file, binding, model, label);
  const lights = file.lights.map((light) =>
    light.enabled && light.hgrp.m_lightNPRType !== NPR_TYPE_SCENE
      ? parseLight(light, groundOrigin, anchors, label)
      : undefined,
  );
  const groups = new Map<string, RigMember[]>();
  for (const group of file.groups) {
    const members: RigMember[] = [];
    for (const member of group.members) {
      const light = member.light === null ? undefined : lights[member.light];
      if (light) {
        members.push({
          light,
          intensity: member.intensity,
          fogAlpha: member.fogAlpha,
          faded: true,
        });
      }
    }
    for (const index of group.uncontrolled) {
      const light = lights[index];
      if (light) {
        const own = file.lights[index];
        members.push({
          light,
          intensity: own.intensity,
          fogAlpha: own.hgrp.m_lightNPRData.x,
          faded: false,
        });
      }
    }
    groups.set(group.name, members);
  }
  return { states: file.states, groups, alpha: new Map(), target: undefined };
}

// Fetched when a character is switched on, next to its model, once the model's anchor is known.
// A character without a rig (no Character Info prefab in the client build) contributes no
// lights.
export async function loadHGRPLightRig(
  character: HGRPStageCharacter,
  model: GLTFModel,
): Promise<void> {
  const { lightingUrl, lightingBindingUrl } = character.source;
  if (!lightingUrl || rigs.has(character.assetId)) {
    return;
  }
  const [file, binding] = await Promise.all([
    fetch(lightingUrl).then((response) => response.json() as Promise<HGRPLightRigFile>),
    lightingBindingUrl
      ? fetch(lightingBindingUrl).then(
          (response) => response.json() as Promise<HGRPLightRigBinding>,
        )
      : Promise.resolve(undefined),
  ]);
  const rig = parseRig(file, binding, model, character.anchor, character.label);
  rigs.set(character.assetId, rig);
  hgrpLightRig.loaded = [...rigs.values()].reduce(
    (sum, each) => sum + [...each.groups.values()].reduce((n, members) => n + members.length, 0),
    0,
  );
  const lit = rig.groups.get(rig.states[hgrpLightRig.page] ?? '')?.length ?? 0;
  console.log(
    `[hgrp] ${character.label}: light rig ${rig.groups.size} groups, ${lit} lit for ${hgrpLightRig.page}`,
  );
}

// Steps a rig's group alphas toward its page's group: the page's group rises to 1 and every
// other lit group falls to 0, at the tween's rate. A rig first seen lights its page at once,
// as Character Info does when it opens on a page (isFast).
function stepAlphas(rig: Rig, deltaSeconds: number): void {
  const target = rig.states[hgrpLightRig.page];
  if (rig.target === undefined) {
    rig.alpha.clear();
    if (target) rig.alpha.set(target, 1);
    rig.target = target ?? '';
    return;
  }
  rig.target = target ?? '';
  const step = deltaSeconds / FADE_SECONDS;
  if (target && !rig.alpha.has(target)) rig.alpha.set(target, 0);
  for (const [group, alpha] of rig.alpha) {
    const next = group === target ? Math.min(alpha + step, 1) : alpha - step;
    if (next <= 0) rig.alpha.delete(group);
    else rig.alpha.set(group, next);
  }
}

const scratchPosition = vec3.create();
const scratchDirection = vec3.create();
const scratchRotation = mat3.create();
const scratchNode = mat4.create();
const scratchNodeRotation = quat.create();
const scratchLightRotation = quat.create();
const FORWARD: vec3 = [0, 0, 1];

// The light's model-space position and direction this frame: the prefab's, or its follower's
// from the posed anchor node. The node's glb rotation is taken back to its FBX frame first, the
// frame the follower's offsets are expressed in.
function placeLight(
  light: RigLight,
  skeleton: SkeletonComponent | undefined,
  position: vec3,
  direction: vec3,
): void {
  const follower = light.follower;
  const worlds = skeleton?.worldMatrices;
  if (!follower || !worlds) {
    vec3.copy(position, light.position);
    vec3.copy(direction, light.direction);
    return;
  }
  const node = follower.anchor.node;
  mat4.copy(scratchNode, worlds.subarray(node * 16, node * 16 + 16) as unknown as mat4);
  mat4.getTranslation(position, scratchNode);
  if (!follower.withRotation) {
    vec3.add(position, position, follower.offset);
    vec3.copy(direction, light.direction);
    return;
  }
  mat4.getRotation(scratchNodeRotation, scratchNode);
  quat.multiply(scratchNodeRotation, scratchNodeRotation, follower.anchor.inverseFrame);
  vec3.transformQuat(direction, follower.offset, scratchNodeRotation);
  vec3.add(position, position, direction);
  quat.multiply(scratchLightRotation, scratchNodeRotation, follower.localRotation);
  vec3.transformQuat(direction, FORWARD, scratchLightRotation);
}

// The world-space lights handed to the renderer, rebuilt in place: this is a per-frame path,
// so the objects are pooled rather than allocated.
const pool: SceneLight[] = [];
const active: SceneLight[] = [];

function pooled(index: number): SceneLight {
  const existing = pool[index];
  if (existing) {
    return existing;
  }
  const light: SceneLight = {
    position: [0, 0, 0],
    color: [0, 0, 0],
    range: 0,
    falloffExponent: 0,
    spotDirection: [0, 0, 0],
    cosOuterAngle: 0,
    spotAngleScale: 0,
    isSpot: false,
    nprType: 0,
    nprParams: [0, 0, 0, 0],
    specularIntensity: 1,
  };
  pool[index] = light;
  return light;
}

// Rebuilt every render tick rather than cached per placement change: the rig has to follow the
// character's transform and pose, and a few dozen transforms per frame is nothing next to
// tracking every way the placement can move (panel, global scale, relayout). Runs after
// SkeletonPoseSystem, whose world matrices the followers read.
export class HGRPLightRigSystem extends System {
  constructor() {
    super('HGRPLightRigSystem', SystemPriorities.ANIMATION_DRIVEN, 'render');
  }

  update(deltaTime: number): void {
    active.length = 0;
    for (const character of hgrpStage.characters) {
      const rig = rigs.get(character.assetId);
      if (!rig || !character.visible || !character.entity) {
        continue;
      }
      const transform = character.entity.getComponent<Transform3DComponent>(
        Transform3DComponent.componentName,
      );
      if (!transform) {
        continue;
      }
      const skeleton = character.entity.getComponent<SkeletonComponent>(
        SkeletonComponent.componentName,
      );
      stepAlphas(rig, deltaTime);
      const world = transform.getWorldMatrix() as unknown as mat4;
      mat3.fromMat4(scratchRotation, world);
      for (const [group, alpha] of rig.alpha) {
        for (const member of rig.groups.get(group) ?? []) {
          const { light } = member;
          const weight = member.faded ? alpha : 1;
          placeLight(light, skeleton, scratchPosition, scratchDirection);
          vec3.transformMat4(scratchPosition, scratchPosition, world);
          vec3.transformMat3(scratchDirection, scratchDirection, scratchRotation);
          vec3.normalize(scratchDirection, scratchDirection);
          const out = pooled(active.length);
          vec3.copy(out.position as vec3, scratchPosition);
          vec3.copy(out.spotDirection as vec3, scratchDirection);
          const intensity = member.intensity * weight;
          out.color[0] = light.color[0] * intensity;
          out.color[1] = light.color[1] * intensity;
          out.color[2] = light.color[2] * intensity;
          // In the assets' metres, as authored: the shading converts the world distance into
          // that space through the draw's own model scale, like every other HGRP length.
          out.range = light.range;
          out.falloffExponent = light.falloffExponent;
          out.cosOuterAngle = light.cosOuterAngle;
          out.spotAngleScale = light.spotAngleScale;
          out.isSpot = light.isSpot;
          out.nprType = light.nprType;
          // A fog light's first parameter is its fog alpha, which the controller scales like
          // the intensity (m_lightNPRFogAlpha = member fogAlpha x group alpha)
          out.nprParams[0] =
            light.nprType === NPR_TYPE_FOG ? member.fogAlpha * weight : light.nprParams[0];
          out.nprParams[1] = light.nprParams[1];
          out.nprParams[2] = light.nprParams[2];
          out.nprParams[3] = light.nprParams[3];
          out.specularIntensity = light.specularIntensity;
          active.push(out);
        }
      }
    }
    sceneLights.lights = active;
  }
}
