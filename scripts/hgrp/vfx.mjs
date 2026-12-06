/**
 * Effect (VFX) cook: the export's Unity effect prefabs into the engine's effect format
 * (packages/renderer/src/assets/vfx/types.ts).
 *
 *   node scripts/hgrp/vfx.mjs --src <export-root> [--out <hgrp root>] [--chars laevat,...]
 *                             [--triggers-only]
 *
 * Reads <export-root>/_vfx/ (index.json, effects/<name>.json + .preset.json, meshes/*.obj,
 * textures/) and each actor's Animators (<export-root>/<actor>/animator/, animator-controller.mjs);
 * writes into the hgrp asset root:
 *
 *   _vfx/<effect>.vfx.json      VfxEffect: nodes in the engine frame, particle systems with
 *                               curves and gradients sampled, mesh renderers, the effect
 *                               controller, its own Animators' clips as node tracks
 *                               (vfx-animation.mjs), what was dropped
 *   _vfx/<effect>.preset.json   its materials (material-preset.mjs), namespaced by the effect:
 *                               material names are not unique across effects
 *   _vfx/meshes/<mesh>.glb      the OBJ meshes the effects draw or emit from
 *   _vfx/textures/*.png         the textures those presets reference (convert.mjs then replaces
 *                               the color and normal maps with KTX2, texture-compress.mjs)
 *   <actor>/vfx.json            HGRPVfxTriggers, for an actor already converted: keyed by the
 *                               character's clips, each effect placed on a glb node
 *                               (vfx-mounts.mjs), plus its display config's effects
 *
 * An unfiltered run rebuilds _vfx/ from scratch; --chars cooks those actors' triggers and the
 * effects they use; --triggers-only rewrites the actors' vfx.json alone. Entity render VFX
 * (_vfx/entity/) are cooked by vfx-entity.mjs, the weapons' own effects by vfx-weapons.mjs.
 * Ends with a conversion report.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { Document, NodeIO } from '@gltf-transform/core';
import { readAnimators } from './animator-controller.mjs';
import { completePreset } from './material-preset.mjs';
import { cookEffectAnimations, effectAnimators } from './vfx-animation.mjs';
import { cookEntityVfx, createEntityStats, printEntityReport } from './vfx-entity.mjs';
import { cookWeaponEffects } from './vfx-weapons.mjs';
import {
  minMaxCurve,
  minMaxGradient,
  mirrorAngles,
  mirrorPosition,
  mirrorQuat,
  negateCurve,
  num,
  parseUnityJson,
  round,
  stableSeed,
  unityEulerToQuat,
  vec3Of,
} from './vfx-curves.mjs';
import { readVfxMounts } from './vfx-mounts.mjs';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

// --- Unity enums -------------------------------------------------------------------------------

const SHAPES = {
  0: ['sphere'],
  1: ['sphere', 'shell'],
  2: ['hemisphere'],
  3: ['hemisphere', 'shell'],
  4: ['cone'],
  5: ['box'],
  6: ['mesh'],
  7: ['cone', 'shell'],
  8: ['coneVolume'],
  9: ['coneVolume', 'shell'],
  10: ['circle'],
  11: ['circle', 'shell'],
  12: ['edge'],
  13: ['mesh'],
  14: ['mesh'],
  15: ['boxShell'],
  16: ['boxEdge'],
  17: ['donut'],
  18: ['rectangle'],
};
const SHAPE_ARC_MODES = ['random', 'loop', 'pingPong', 'burstSpread'];
const MESH_PLACEMENT = ['vertex', 'edge', 'triangle'];
const RENDER_MODES = ['billboard', 'stretched', 'horizontal', 'vertical', 'mesh', 'none'];
const ALIGNMENTS = ['view', 'world', 'local', 'facing', 'velocity'];
// ParticleSystemSortMode: None, Distance, OldestInFront, YoungestInFront, Depth
const SORT_MODES = ['none', 'distance', 'oldestFirst', 'youngestFirst', 'distance'];
const SCALING_MODES = ['hierarchy', 'local', 'shape'];
const SUB_EMITTER_TYPES = ['birth', 'collision', 'death', 'trigger', 'manual'];
const SUB_EMITTER_INHERIT = ['color', 'size', 'rotation', 'lifetime', 'duration'];
const TRAIL_TEXTURE_MODES = ['stretch', 'tile', 'distributePerSegment', 'repeatPerSegment'];

// ParticleSystemVertexStream, in enum order (this Unity version has UV3 / UV4: the systems
// with Custom Data in vector mode name streams 34 / 38, Custom1XYZW / Custom2XYZW)
const VERTEX_STREAMS = [
  'position',
  'normal',
  'tangent',
  'color',
  'uv',
  'uv2',
  'uv3',
  'uv4',
  'animBlend',
  'animFrame',
  'center',
  'vertexID',
  'sizeX',
  'sizeXY',
  'size',
  'rotation',
  'rotation3D',
  'rotationSpeed',
  'rotation3DSpeed',
  'velocity',
  'speed',
  'ageLifetime',
  'invStartLifetime',
  'randomX',
  'randomXY',
  'randomXYZ',
  'random',
  'varyingRandomX',
  'varyingRandomXY',
  'varyingRandomXYZ',
  'varyingRandom',
  'custom1X',
  'custom1XY',
  'custom1XYZ',
  'custom1',
  'custom2X',
  'custom2XY',
  'custom2XYZ',
  'custom2',
  'noiseSumX',
  'noiseSumXY',
  'noiseSumXYZ',
  'noiseImpulseX',
  'noiseImpulseXY',
  'noiseImpulseXYZ',
  'meshIndex',
  'particleIndex',
];
// What the renderer feeds when m_UseCustomVertexStreams is off
const DEFAULT_VERTEX_STREAMS = ['position', 'normal', 'color', 'uv'];

// Modules the engine format carries; the rest are reported when enabled
const UNSUPPORTED_MODULES = [
  'ExternalForcesModule',
  'CollisionModule',
  'TriggerModule',
  'LightsModule',
  'SizeBySpeedModule',
  'ColorBySpeedModule',
  'LifetimeByEmitterSpeedModule',
];

// --- Report ------------------------------------------------------------------------------------

export function createStats() {
  const counter = () => new Map();
  return {
    effects: 0,
    systems: 0,
    meshRenderers: 0,
    modules: counter(),
    unsupported: counter(),
    renderModes: counter(),
    streams: counter(),
    streamCustomMismatch: 0,
    shapes: counter(),
    simulationSpace: counter(),
    autoSeeds: 0,
    meshes: 0,
    meshesWithoutUv: [],
    textures: 0,
    texturesMissing: new Set(),
    materialsMissing: new Set(),
    triggers: {
      actors: 0,
      states: 0,
      effects: 0,
      noClip: 0,
      empty: 0,
      followMainObjRotation: 0,
      unplaced: [],
      unpaired: [],
      mountWarnings: [],
    },
    triggersSkipped: [],
    unresolvedEffects: new Set(),
    entityVfx: 0,
    animatedEffects: 0,
    entityNames: new Set(),
    entityVfxNamed: new Set(),
  };
}

function count(map, key, by = 1) {
  map.set(key, (map.get(key) ?? 0) + by);
}

function printCounts(title, map) {
  const rows = [...map].sort((a, b) => b[1] - a[1] || String(a[0]).localeCompare(String(b[0])));
  console.log(`  ${title}: ${rows.map(([k, v]) => `${k} ${v}`).join(', ') || '-'}`);
}

function printReport(stats) {
  console.log('\n[vfx] conversion report');
  console.log(
    `  effects ${stats.effects}, particle systems ${stats.systems}, mesh renderers ${stats.meshRenderers}, ` +
      `meshes ${stats.meshes}, textures ${stats.textures}`,
  );
  printCounts('modules enabled', stats.modules);
  printCounts('render modes', stats.renderModes);
  printCounts('shapes', stats.shapes);
  printCounts('simulation space', stats.simulationSpace);
  printCounts('vertex streams (custom stream lists)', stats.streams);
  console.log(
    `  custom1/custom2 streams without the matching Custom Data vector: ${stats.streamCustomMismatch}`,
  );
  console.log(`  autoRandomSeed systems given a stable seed: ${stats.autoSeeds}`);
  printCounts('unsupported (by kind)', stats.unsupported);
  if (stats.meshesWithoutUv.length) {
    console.log(`  meshes without UVs: ${stats.meshesWithoutUv.join(', ')}`);
  }
  if (stats.materialsMissing.size) {
    console.log(
      `  renderer materials not in the preset: ${[...stats.materialsMissing].join(', ')}`,
    );
  }
  if (stats.texturesMissing.size) {
    console.log(`  textures not in the export: ${[...stats.texturesMissing].join(', ')}`);
  }
  const t = stats.triggers;
  console.log(
    `  triggers: ${t.actors} actors, ${t.states} state entries, ${t.effects} effect spawns; ` +
      `${t.noClip} states without a clip and ${t.empty} empty effect items dropped; ` +
      `shouldFollowMainObjRotation set on ${t.followMainObjRotation} ` +
      `(the character's axes, which a root that does not follow its mount keeps anyway)`,
  );
  for (const [label, rows] of [
    ['triggers dropped, mount not in the model', t.unplaced],
    ['prop clips paired with no character clip (their triggers dropped)', t.unpaired],
    [
      'props whose recovered mount frames failed the check (their triggers dropped)',
      t.mountWarnings,
    ],
  ]) {
    if (rows.length) console.log(`  ${label}: ${rows.length}\n    ${rows.join('\n    ')}`);
  }
  if (stats.triggersSkipped.length) {
    console.log(
      `  triggers not written (actor not converted): ${stats.triggersSkipped.join(', ')}`,
    );
  }
  const unresolved = [...stats.unresolvedEffects].sort();
  const entityOnly = unresolved.filter((name) => stats.entityNames.has(name));
  const missing = unresolved.filter((name) => !stats.entityNames.has(name));
  console.log(
    `  trigger / display names that are entity render VFX only: ${entityOnly.length}` +
      (missing.length ? `; in neither library: ${missing.join(', ')}` : ''),
  );
  console.log(
    `  entity render VFX: ${stats.entityVfx} in the export, ${stats.entityVfxNamed.size} named by ` +
      `the cooked effects`,
  );
  if (stats.entityCook) printEntityReport(stats.entityCook);
  console.log(
    `  effects animated by their Animator / EffectAnimation clips (VfxEffect.animations): ` +
      `${stats.animatedEffects}`,
  );
  console.log(
    '  colors: startColor, color over lifetime and trail gradients are linearized ' +
      '(Unity GammaToLinearSpace; every renderer has m_ApplyActiveColorSpace), alpha kept',
  );
}

// --- Effect prefab -----------------------------------------------------------------------------

function ref(objects, pptr) {
  if (!pptr || pptr.m_PathID === '0' || pptr.m_PathID === undefined) return undefined;
  return objects[pptr.m_PathID];
}

function meshFile(mesh) {
  return mesh?.file ? `meshes/${path.basename(mesh.file, '.obj')}.glb` : undefined;
}

function curve3(separate, x, y, z) {
  return separate
    ? { separate: true, x: minMaxCurve(x), y: minMaxCurve(y), z: minMaxCurve(z) }
    : { separate: false, x: minMaxCurve(x) };
}

// Euler angles (startRotation, rotation over lifetime, rotation by speed): in a non-separate
// curve the one value is the rotation about z (the billboard roll)
function angles3(separate, x, y, z) {
  if (!separate) return { separate: false, x: negateCurve(minMaxCurve(z)) };
  return {
    separate: true,
    ...mirrorAngles({ x: minMaxCurve(x), y: minMaxCurve(y), z: minMaxCurve(z) }),
  };
}

function direction3(x, y, z) {
  return { x: negateCurve(minMaxCurve(x)), y: minMaxCurve(y), z: minMaxCurve(z) };
}

// A Unity column-major 4x4 in the engine frame: X mirrored on both sides (M B M). The export's
// `.skin.json` bind poses are column-major (translation in elements 12-14), whatever its README
// says
function mirrorMatrix(columnMajor) {
  const sign = [-1, 1, 1, 1];
  const out = new Array(16);
  for (let c = 0; c < 4; c++) {
    for (let r = 0; r < 4; r++) out[c * 4 + r] = round(columnMajor[c * 4 + r] * sign[r] * sign[c]);
  }
  return out;
}

// A VFXSceneDark (the client's "scene color adjustment", HGVFXManager): while its object is
// active and it is enabled it scales the colour of everything drawn before the transparents
// except the characters. Colours as authored (linear, Unity's Color fields)
function sceneDarkOf(data, node) {
  const color = data._sceneDarkColor;
  return {
    node,
    enabled: data.m_Enabled !== 0,
    dark: round(num(data._sceneDark)),
    color: [round(num(color.r)), round(num(color.g)), round(num(color.b))],
    saturation: data._useSceneSaturation ? round(num(data._sceneSaturation)) : null,
    stopAutoExposure: !!data._stopAutoExposure,
  };
}

export class EffectCook {
  // `srcDir`: the folder the prefab's mesh files are relative to
  constructor(name, prefab, presetMaterials, stats, srcDir) {
    this.name = name;
    this.objects = prefab.objects;
    this.presetMaterials = presetMaterials;
    this.stats = stats;
    this.srcDir = srcDir;
    this.unsupported = [];
    // glb path -> {obj, skin?}: the source OBJ and skin (`.skin.json`), relative to srcDir
    this.meshes = new Map();
    this.nodeOfTransform = new Map();
    this.materials = new Set();
    this.root = prefab.root;
    // MonoScript PathID -> script class, for the clips that key a MonoBehaviour's fields by it
    this.scripts = new Map();
  }

  drop(kind, where) {
    this.unsupported.push(where === undefined ? kind : `${kind}@${where}`);
    count(this.stats.unsupported, kind);
  }

  material(pptr) {
    const material = ref(this.objects, pptr);
    if (!material) return null;
    if (!this.presetMaterials[material.name]) {
      this.stats.materialsMissing.add(`${this.name}/${material.name}`);
      return null;
    }
    this.materials.add(material.name);
    return material.name;
  }

  mesh(pptr, where) {
    const mesh = ref(this.objects, pptr);
    if (!mesh) return undefined;
    const file = meshFile(mesh);
    if (!file) {
      this.drop('mesh:notExported', where);
      return undefined;
    }
    this.meshes.set(file, { obj: mesh.file, ...(mesh.skin ? { skin: mesh.skin } : {}) });
    return file;
  }

  // The skin of a SkinnedMeshRenderer: its bones as node indices and the mesh's bind poses in
  // the engine frame; undefined (reported) when the export carries no skin or a bone is not a
  // node of the effect
  skin(data, where) {
    const mesh = ref(this.objects, data.m_Mesh);
    if (!mesh?.skin) {
      this.drop('SkinnedMeshRenderer:noSkin', where);
      return undefined;
    }
    const skin = JSON.parse(fs.readFileSync(path.join(this.srcDir, mesh.skin), 'utf8'));
    const bones = data.m_Bones.map((bone) => this.nodeOfTransform.get(String(bone.m_PathID)));
    if (bones.some((bone) => bone === undefined) || bones.length !== skin.bindPoses.length) {
      this.drop('SkinnedMeshRenderer:bonesOutsideEffect', where);
      return undefined;
    }
    return { bones, bindPoses: skin.bindPoses.flatMap(mirrorMatrix) };
  }

  cook() {
    const nodes = [];
    const gameObjects = [];
    const visit = (transformId, parent) => {
      const transform = this.objects[transformId];
      const data = transform.data;
      const gameObject = ref(this.objects, data.m_GameObject);
      const index = nodes.length;
      this.nodeOfTransform.set(String(transformId), index);
      // Spawning an effect places its root at the mount: the prefab root's own position and
      // rotation (where it sat in the authoring scene) are overwritten, its scale is kept
      const isRoot = parent < 0;
      nodes.push({
        name: gameObject?.data.m_Name ?? '',
        parent,
        position: isRoot ? [0, 0, 0] : mirrorPosition(vec3Of(data.m_LocalPosition)),
        rotation: isRoot
          ? [0, 0, 0, 1]
          : mirrorQuat([
              num(data.m_LocalRotation.X),
              num(data.m_LocalRotation.Y),
              num(data.m_LocalRotation.Z),
              num(data.m_LocalRotation.W),
            ]),
        scale: vec3Of(data.m_LocalScale).map(round),
        // Spawning activates the root; an inactive child stays hidden until a clip switches it on
        active: isRoot || gameObject?.data.m_IsActive !== false,
      });
      gameObjects.push(gameObject);
      for (const child of data.m_Children) visit(child.m_PathID, index);
    };
    visit(this.root, -1);

    const components = gameObjects.map((gameObject) =>
      (gameObject?.data.m_Components ?? []).map((c) => [c.m_PathID, this.objects[c.m_PathID]]),
    );
    // Sub-emitters refer to their systems by PathID, so every system gets its index first
    const systemIndex = new Map();
    components.forEach((list) => {
      for (const [id, component] of list) {
        if (component?.type === 'ParticleSystem') systemIndex.set(id, systemIndex.size);
      }
    });

    const systems = [];
    const meshRenderers = [];
    const sceneDarks = [];
    const entityVfx = new Set();
    let logic;
    components.forEach((list, node) => {
      const where = nodes[node].name;
      const byType = new Map();
      for (const [, component] of list) {
        if (component) byType.set(component.type, component);
      }
      for (const [, component] of list) {
        if (!component) continue;
        switch (component.type) {
          case 'Transform':
          case 'ParticleSystemRenderer':
          case 'MeshFilter':
          // Its clips come from the export's animator folder (vfx-animation.mjs); one with no
          // controller plays nothing of its own
          case 'Animator':
            break;
          case 'ParticleSystem':
            systems.push(
              this.system(
                component.data,
                byType.get('ParticleSystemRenderer')?.data,
                node,
                systems.length,
                systemIndex,
                where,
              ),
            );
            break;
          case 'MeshRenderer':
          case 'SkinnedMeshRenderer': {
            const renderer = this.meshRenderer(component, byType.get('MeshFilter'), node, where);
            if (renderer) meshRenderers.push(renderer);
            break;
          }
          case 'MonoBehaviour': {
            const data = component.data;
            if (data.effectLogicCfg) {
              if (logic) this.drop('effectLogic:second', where);
              const cfg = data.effectLogicCfg;
              // EffectLogicCfg.totalFadeOutTime: how long the effect outlives its duration
              const autoFade = !!cfg.autoFade;
              logic = {
                duration: round(num(cfg.duration)),
                loop: !!cfg.isLoop,
                delay: round(num(cfg.delay)),
                fadeOut: round(num(cfg.fadeoutTime) + (autoFade ? num(cfg.endFadeTime) : 0)),
                ...(autoFade
                  ? {
                      autoFade: {
                        fadeIn: round(num(cfg.startFadeTime)),
                        fadeOut: round(num(cfg.endFadeTime)),
                      },
                    }
                  : {}),
              };
              if (cfg.randomDelay) this.drop('effectLogic:randomDelay', where);
              for (const vfx of data.effectEntityRenderVfxCfg?.vfxNames ?? []) entityVfx.add(vfx);
            } else if ('startAnimationClip' in data) {
              // The client's EffectAnimation: its clips are the effect's `effectAnimation`
              // animator rows (vfx-animation.mjs)
            } else if (component.script === 'VFXSceneDark') {
              this.scripts.set(String(data.m_Script.m_PathID), component.script);
              sceneDarks.push(sceneDarkOf(data, node));
            } else {
              const fields = Object.keys(data).filter((k) => !k.startsWith('m_') && k !== 'Name');
              this.drop(`MonoBehaviour{${fields[0] ?? ''}}`, where);
            }
            break;
          }
          default:
            this.drop(component.type, where);
        }
      }
    });
    for (const vfx of entityVfx) this.stats.entityVfxNamed.add(vfx);

    this.stats.effects++;
    return {
      schemaVersion: 1,
      name: this.name,
      nodes,
      systems,
      meshRenderers,
      ...(sceneDarks.length ? { sceneDarks } : {}),
      entityVfx: [...entityVfx],
      ...(logic ? { logic } : {}),
      preset: `${this.name}.preset.json`,
      unsupported: this.unsupported,
    };
  }

  meshRenderer(component, meshFilter, node, where) {
    const data = component.data;
    // A disabled renderer draws nothing until one of the effect's clips enables it
    const enabled = !(data.m_Enabled === false || data.m_Enabled === 0);
    const pptr = component.type === 'MeshRenderer' ? meshFilter?.data.m_Mesh : data.m_Mesh;
    const mesh = this.mesh(pptr, where);
    if (!mesh) return undefined;
    // A SkinnedMeshRenderer ignores its GameObject's transform: bones x bindposes place its
    // vertices
    let skin;
    if (component.type === 'SkinnedMeshRenderer') {
      skin = this.skin(data, where);
      if (!skin) return undefined;
    }
    this.stats.meshRenderers++;
    return {
      node,
      mesh,
      materials: data.m_Materials.map((m) => this.material(m)),
      ...(skin ? { skin } : {}),
      ...(enabled ? {} : { enabled: false }),
    };
  }

  system(ps, renderer, node, index, systemIndex, where) {
    const stats = this.stats;
    stats.systems++;
    const initial = ps.InitialModule;
    const enabled = (module) => {
      const on = !!ps[module]?.enabled;
      if (on) count(stats.modules, module);
      return on;
    };
    for (const module of UNSUPPORTED_MODULES) {
      if (enabled(module)) this.drop(module, where);
    }
    if (ps.ringBufferMode !== 0) this.drop('ringBufferMode', where);
    if (ps.moveWithTransform === 2) this.drop('simulationSpace:custom', where);

    const seed = ps.autoRandomSeed ? stableSeed(`${this.name}#${index}`) : ps.randomSeed >>> 0;
    if (ps.autoRandomSeed) stats.autoSeeds++;
    const simulationSpace = ps.moveWithTransform === 0 ? 'local' : 'world';
    count(stats.simulationSpace, simulationSpace);

    const system = {
      node,
      duration: round(num(ps.lengthInSec)),
      looping: !!ps.looping,
      prewarm: !!ps.prewarm,
      startDelay: minMaxCurve(ps.startDelay),
      simulationSpeed: round(num(ps.simulationSpeed)),
      simulationSpace,
      scalingMode: SCALING_MODES[ps.scalingMode],
      seed,
      maxParticles: initial.maxNumParticles,

      startLifetime: minMaxCurve(initial.startLifetime),
      startSpeed: minMaxCurve(initial.startSpeed),
      startSize: curve3(initial.size3D, initial.startSize, initial.startSizeY, initial.startSizeZ),
      startRotation: angles3(
        initial.rotation3D,
        initial.startRotationX,
        initial.startRotationY,
        initial.startRotation,
      ),
      startColor: minMaxGradient(initial.startColor),
      gravityModifier: minMaxCurve(initial.gravityModifier),
      randomizeRotationDirection: round(num(initial.randomizeRotationDirection)),

      emission: this.emission(ps.EmissionModule, enabled('EmissionModule')),
    };

    if (enabled('ShapeModule')) system.shape = this.shape(ps.ShapeModule, where);
    if (enabled('VelocityModule')) {
      const v = ps.VelocityModule;
      system.velocityOverLifetime = {
        linear: direction3(v.x, v.y, v.z),
        space: v.inWorldSpace ? 'world' : 'local',
        // Orbital velocity is an angular velocity: mirrored like a rotation
        orbital: mirrorAngles({
          x: minMaxCurve(v.orbitalX),
          y: minMaxCurve(v.orbitalY),
          z: minMaxCurve(v.orbitalZ),
        }),
        offset: direction3(v.orbitalOffsetX, v.orbitalOffsetY, v.orbitalOffsetZ),
        radial: minMaxCurve(v.radial),
        speedModifier: minMaxCurve(v.speedModifier),
      };
    }
    if (enabled('ClampVelocityModule')) {
      const c = ps.ClampVelocityModule;
      system.limitVelocityOverLifetime = {
        separateAxes: !!c.separateAxis,
        speed: c.separateAxis
          ? { separate: true, x: minMaxCurve(c.x), y: minMaxCurve(c.y), z: minMaxCurve(c.z) }
          : { separate: false, x: minMaxCurve(c.magnitude) },
        space: c.inWorldSpace ? 'world' : 'local',
        dampen: round(num(c.dampen)),
        drag: minMaxCurve(c.drag),
        multiplyDragBySize: !!c.multiplyDragByParticleSize,
        multiplyDragByVelocity: !!c.multiplyDragByParticleVelocity,
      };
    }
    if (enabled('InheritVelocityModule')) {
      const m = ps.InheritVelocityModule;
      system.inheritVelocity = {
        mode: m.m_Mode === 0 ? 'initial' : 'current',
        curve: minMaxCurve(m.m_Curve),
      };
    }
    if (enabled('ForceModule')) {
      const f = ps.ForceModule;
      system.forceOverLifetime = {
        ...direction3(f.x, f.y, f.z),
        space: f.inWorldSpace ? 'world' : 'local',
      };
      if (f.randomizePerFrame) this.drop('ForceModule:randomizePerFrame', where);
    }
    if (enabled('NoiseModule')) {
      const n = ps.NoiseModule;
      system.noise = {
        separateAxes: !!n.separateAxes,
        strength: curve3(n.separateAxes, n.strength, n.strengthY, n.strengthZ),
        frequency: round(num(n.frequency)),
        scrollSpeed: minMaxCurve(n.scrollSpeed),
        damping: !!n.damping,
        octaves: n.octaves,
        octaveMultiplier: round(num(n.octaveMultiplier)),
        octaveScale: round(num(n.octaveScale)),
        positionAmount: minMaxCurve(n.positionAmount),
        rotationAmount: minMaxCurve(n.rotationAmount),
        sizeAmount: minMaxCurve(n.sizeAmount),
      };
      if (n.remapEnabled) this.drop('NoiseModule:remap', where);
    }
    if (enabled('ColorModule')) system.colorOverLifetime = minMaxGradient(ps.ColorModule.gradient);
    if (enabled('SizeModule')) {
      const s = ps.SizeModule;
      system.sizeOverLifetime = curve3(s.separateAxes, s.curve, s.y, s.z);
    }
    if (enabled('RotationModule')) {
      const r = ps.RotationModule;
      system.rotationOverLifetime = angles3(r.separateAxes, r.x, r.y, r.curve);
    }
    if (enabled('RotationBySpeedModule')) {
      const r = ps.RotationBySpeedModule;
      system.rotationBySpeed = {
        curve: angles3(r.separateAxes, r.x, r.y, r.curve),
        range: [round(num(r.range.x)), round(num(r.range.y))],
      };
    }
    if (enabled('UVModule')) system.textureSheet = this.textureSheet(ps.UVModule, where);
    if (enabled('CustomDataModule')) system.customData = this.customData(ps.CustomDataModule);
    if (enabled('SubModule')) {
      system.subEmitters = [];
      for (const sub of ps.SubModule.subEmitters) {
        if (sub.emitter.m_PathID === '0') continue;
        const target = systemIndex.get(sub.emitter.m_PathID);
        if (target === undefined) {
          this.drop('SubModule:emitterOutsideEffect', where);
          continue;
        }
        system.subEmitters.push({
          system: target,
          type: SUB_EMITTER_TYPES[sub.type],
          inherit: SUB_EMITTER_INHERIT.filter((_, bit) => sub.properties & (1 << bit)),
          probability: round(num(sub.emitProbability)),
        });
      }
    }
    const trails = enabled('TrailModule');
    if (trails) system.trails = this.trails(ps.TrailModule);
    system.renderer = this.renderer(renderer, ps, trails, where);
    return system;
  }

  emission(e, on) {
    if (!on) {
      const zero = { kind: 'const', value: 0 };
      return { rateOverTime: zero, rateOverDistance: zero, bursts: [] };
    }
    return {
      rateOverTime: minMaxCurve(e.rateOverTime),
      rateOverDistance: minMaxCurve(e.rateOverDistance),
      bursts: e.m_Bursts.slice(0, e.m_BurstCount).map((b) => ({
        time: round(num(b.time)),
        count: minMaxCurve(b.countCurve),
        cycles: b.cycleCount,
        interval: round(num(b.repeatInterval)),
        probability: round(num(b.probability)),
      })),
    };
  }

  shape(s, where) {
    const [type, shell] = SHAPES[s.type] ?? [];
    if (!type) {
      this.drop(`shape:${s.type}`, where);
      return undefined;
    }
    count(this.stats.shapes, type);
    const shape = {
      type,
      radius: round(num(s.radius.value)),
      radiusThickness: shell ? 0 : round(num(s.radiusThickness)),
      angle: round((num(s.angle) * Math.PI) / 180),
      arc: round((num(s.arc.value) * Math.PI) / 180),
      arcMode: SHAPE_ARC_MODES[s.arc.mode],
      length: round(num(s.length)),
      donutRadius: round(num(s.donutRadius)),
      boxThickness: vec3Of(s.boxThickness).map(round),
      position: mirrorPosition(vec3Of(s.m_Position)),
      rotation: mirrorQuat(unityEulerToQuat(vec3Of(s.m_Rotation))).map(round),
      scale: vec3Of(s.m_Scale).map(round),
      alignToDirection: !!s.alignToDirection,
      randomDirection: round(num(s.randomDirectionAmount)),
      sphericalDirection: round(num(s.sphericalDirectionAmount)),
      randomPosition: round(num(s.randomPositionAmount)),
      meshEmitFrom: MESH_PLACEMENT[s.placementMode] ?? 'vertex',
    };
    if (s.arc.mode !== 0) {
      shape.arcSpeed = minMaxCurve(s.arc.speed);
      shape.arcSpread = round(num(s.arc.spread));
    }
    if (s.radius.mode !== 0) {
      shape.radiusMode = SHAPE_ARC_MODES[s.radius.mode];
      shape.radiusSpeed = minMaxCurve(s.radius.speed);
      shape.radiusSpread = round(num(s.radius.spread));
    }
    if (type === 'mesh') {
      const source =
        s.type === 6
          ? s.m_Mesh
          : s.type === 13
            ? this.meshFilterOf(s.m_MeshRenderer)
            : ref(this.objects, s.m_SkinnedMeshRenderer)?.data.m_Mesh;
      const mesh = this.mesh(source, where);
      if (mesh) shape.mesh = mesh;
      else this.drop('shape:meshMissing', where);
    }
    if (s.m_Texture.m_PathID !== '0') this.drop('shape:texture', where);
    return shape;
  }

  meshFilterOf(rendererPPtr) {
    const renderer = ref(this.objects, rendererPPtr);
    const gameObject = renderer && ref(this.objects, renderer.data.m_GameObject);
    for (const c of gameObject?.data.m_Components ?? []) {
      const component = this.objects[c.m_PathID];
      if (component?.type === 'MeshFilter') return component.data.m_Mesh;
    }
    return undefined;
  }

  textureSheet(uv, where) {
    if (uv.mode !== 0) this.drop('textureSheet:sprites', where);
    if (uv.timeMode !== 0) this.drop('textureSheet:timeMode', where);
    if (num(uv.flipU) !== 0 || num(uv.flipV) !== 0) this.drop('textureSheet:flip', where);
    const mode = uv.animationType === 0 ? 'wholeSheet' : 'singleRow';
    // The serialized start frame is a fraction of the animation's frames; the format counts
    // frames
    const frames = mode === 'wholeSheet' ? uv.tilesX * uv.tilesY : uv.tilesX;
    const startFrame = minMaxCurve(uv.startFrame);
    const toFrames = (v) => round(v * frames);
    return {
      tilesX: uv.tilesX,
      tilesY: uv.tilesY,
      mode,
      rowMode: ['custom', 'random', 'meshIndex'][uv.rowMode],
      row: uv.rowIndex,
      frameOverTime: minMaxCurve(uv.frameOverTime),
      startFrame:
        startFrame.kind === 'const'
          ? { kind: 'const', value: toFrames(startFrame.value) }
          : startFrame.kind === 'randomConst'
            ? { kind: 'randomConst', min: toFrames(startFrame.min), max: toFrames(startFrame.max) }
            : { ...startFrame, scale: toFrames(startFrame.scale) },
      cycles: round(num(uv.cycles)),
    };
  }

  // Custom Data mode: 0 disabled, 1 vector, 2 color
  customData(c) {
    const stream = (i) => {
      const mode = c[`mode${i}`];
      if (mode === 1) {
        const components = [];
        for (let k = 0; k < c[`vectorComponentCount${i}`]; k++) {
          components.push(minMaxCurve(c[`vector${i}_${k}`]));
        }
        return { mode: 'vector', components };
      }
      if (mode === 2) return { mode: 'color', color: minMaxGradient(c[`color${i}`]) };
      return undefined;
    };
    const custom1 = stream(0);
    const custom2 = stream(1);
    return { ...(custom1 ? { custom1 } : {}), ...(custom2 ? { custom2 } : {}) };
  }

  trails(t) {
    return {
      mode: t.mode === 0 ? 'particles' : 'ribbon',
      ratio: round(num(t.ratio)),
      lifetime: minMaxCurve(t.lifetime),
      minVertexDistance: round(num(t.minVertexDistance)),
      textureMode: TRAIL_TEXTURE_MODES[t.textureMode],
      ribbonCount: t.ribbonCount,
      worldSpace: !!t.worldSpace,
      dieWithParticles: !!t.dieWithParticles,
      sizeAffectsWidth: !!t.sizeAffectsWidth,
      sizeAffectsLifetime: !!t.sizeAffectsLifetime,
      inheritParticleColor: !!t.inheritParticleColor,
      colorOverLifetime: minMaxGradient(t.colorOverLifetime),
      widthOverTrail: minMaxCurve(t.widthOverTrail),
      colorOverTrail: minMaxGradient(t.colorOverTrail),
      splitSubEmitterRibbons: !!t.splitSubEmitterRibbons,
      attachRibbonsToTransform: !!t.attachRibbonsToTransform,
    };
  }

  renderer(r, ps, trails, where) {
    const stats = this.stats;
    if (!r) {
      this.drop('renderer:missing', where);
      count(stats.renderModes, 'none');
      return {
        ...this.rendererDefaults(),
        mode: 'none',
        vertexStreams: [...DEFAULT_VERTEX_STREAMS],
      };
    }
    // A disabled renderer draws nothing until one of the effect's clips enables it; its system
    // simulates either way
    const enabled = !(r.m_Enabled === false || r.m_Enabled === 0);
    const mode = RENDER_MODES[r.m_RenderMode];
    count(stats.renderModes, mode);
    if (r.m_SortMode === 4) this.drop('renderer:sortByDepth', where);
    if (num(r.m_RendererSortingFudge) !== 0) this.drop('renderer:rendererSortingFudge', where);

    const materials = r.m_Materials;
    const material = this.material(materials[0]);
    const trailMaterial = trails ? this.material(materials[1]) : null;
    if (materials.length > (trails ? 2 : 1)) this.drop('renderer:extraMaterials', where);

    let vertexStreams = DEFAULT_VERTEX_STREAMS;
    if (r.m_UseCustomVertexStreams) {
      vertexStreams = r.m_VertexStreams.map((s) => VERTEX_STREAMS[s] ?? `stream${s}`);
      count(stats.streams, vertexStreams.join(' '));
      const custom = ps.CustomDataModule;
      const has = (i) => custom.enabled && custom[`mode${i}`] !== 0;
      if (
        (vertexStreams.some((s) => s.startsWith('custom1')) && !has(0)) ||
        (vertexStreams.some((s) => s.startsWith('custom2')) && !has(1))
      ) {
        stats.streamCustomMismatch++;
      }
    }

    const out = {
      mode,
      material,
      trailMaterial,
      alignment: ALIGNMENTS[r.m_RenderAlignment],
      sortMode: SORT_MODES[r.m_SortMode],
      sortingOrder: r.m_SortingOrder,
      sortingFudge: round(num(r.m_SortingFudge)),
      pivot: mirrorPosition(vec3Of(r.m_Pivot)),
      flip: vec3Of(r.m_Flip).map(round),
      lengthScale: round(num(r.m_LengthScale)),
      velocityScale: round(num(r.m_VelocityScale)),
      cameraVelocityScale: round(num(r.m_CameraVelocityScale)),
      minParticleSize: round(num(r.m_MinParticleSize)),
      maxParticleSize: round(num(r.m_MaxParticleSize)),
      vertexStreams: [...vertexStreams],
      ...(enabled ? {} : { enabled: false }),
    };
    if (mode === 'mesh') {
      const meshes = [];
      ['', '1', '2', '3'].forEach((suffix) => {
        const pptr = r[`m_Mesh${suffix}`];
        if (pptr.m_PathID === '0') return;
        const mesh = this.mesh(pptr, where);
        // m_MeshDistribution 1 weights the meshes; 0 picks them uniformly
        const weight = r.m_MeshDistribution === 1 ? round(num(r[`m_MeshWeighting${suffix}`])) : 1;
        if (mesh) meshes.push({ mesh, weight });
      });
      if (meshes.length === 0) this.drop('renderer:meshNotInExport', where);
      else out.mesh = meshes[0].mesh;
      if (meshes.length > 1) out.meshes = meshes;
    }
    return out;
  }

  rendererDefaults() {
    return {
      material: null,
      trailMaterial: null,
      alignment: 'view',
      sortMode: 'none',
      sortingOrder: 0,
      sortingFudge: 0,
      pivot: [0, 0, 0],
      flip: [0, 0, 0],
      lengthScale: 2,
      velocityScale: 0,
      cameraVelocityScale: 0,
      minParticleSize: 0,
      maxParticleSize: 0.5,
    };
  }
}

// --- Meshes ------------------------------------------------------------------------------------

// The export's OBJs are already in the engine frame (Unity's mirrored in x, faces CCW about
// their normals) — vertex for vertex the geometry the character FBXs carry. Only V flips:
// glTF's texture origin is the top left, the convention the character glbs follow. A skinned
// mesh's `skin` (`.skin.json`) gives each OBJ position 4 bone indices and weights, written as
// JOINTS_0 / WEIGHTS_0 (indices into the renderer's bones, VfxMeshRenderer.skin).
export function objToDocument(text, name, skin) {
  const v = [];
  const vt = [];
  const vn = [];
  const groups = [];
  let current;
  for (const line of text.split('\n')) {
    const parts = line.trim().split(/\s+/);
    switch (parts[0]) {
      case 'v':
        v.push(parts.slice(1, 4).map(Number));
        break;
      case 'vt':
        vt.push(parts.slice(1, 3).map(Number));
        break;
      case 'vn':
        vn.push(parts.slice(1, 4).map(Number));
        break;
      case 'g':
        current = { name: parts[1] ?? '', faces: [] };
        groups.push(current);
        break;
      case 'f': {
        if (!current) groups.push((current = { name, faces: [] }));
        const corners = parts.slice(1).map((c) => c.split('/').map((i) => (i ? Number(i) : 0)));
        for (let i = 1; i + 1 < corners.length; i++) {
          current.faces.push(corners[0], corners[i], corners[i + 1]);
        }
        break;
      }
      default:
    }
  }

  const vertexOf = new Map();
  const positions = [];
  const normals = [];
  const uvs = [];
  const joints = [];
  const weights = [];
  const hasUv = vt.length > 0;
  const hasNormal = vn.length > 0;
  const index = ([p, t, n]) => {
    const key = `${p}/${t}/${n}`;
    let i = vertexOf.get(key);
    if (i === undefined) {
      i = vertexOf.size;
      vertexOf.set(key, i);
      positions.push(...v[p - 1]);
      if (skin) {
        for (let k = 0; k < 4; k++) {
          joints.push(skin.boneIndices[(p - 1) * 4 + k]);
          weights.push(skin.boneWeights[(p - 1) * 4 + k]);
        }
      }
      if (hasNormal) normals.push(...(vn[n - 1] ?? [0, 1, 0]));
      if (hasUv) {
        const [u, w] = vt[t - 1] ?? [0, 0];
        uvs.push(u, 1 - w);
      }
    }
    return i;
  };
  const submeshes = groups
    .filter((group) => group.faces.length > 0)
    .map((group) => group.faces.map(index));

  const doc = new Document();
  const buffer = doc.createBuffer();
  const attribute = (array, type) =>
    doc.createAccessor().setType(type).setArray(new Float32Array(array)).setBuffer(buffer);
  const position = attribute(positions, 'VEC3');
  const normal = hasNormal ? attribute(normals, 'VEC3') : undefined;
  const uv = hasUv ? attribute(uvs, 'VEC2') : undefined;
  const jointsAccessor = skin
    ? doc.createAccessor().setType('VEC4').setArray(new Uint16Array(joints)).setBuffer(buffer)
    : undefined;
  const weightsAccessor = skin ? attribute(weights, 'VEC4') : undefined;
  const mesh = doc.createMesh(name);
  for (const indices of submeshes) {
    const primitive = doc
      .createPrimitive()
      .setAttribute('POSITION', position)
      .setIndices(
        doc
          .createAccessor()
          .setType('SCALAR')
          .setArray(vertexOf.size > 65535 ? new Uint32Array(indices) : new Uint16Array(indices))
          .setBuffer(buffer),
      );
    if (normal) primitive.setAttribute('NORMAL', normal);
    if (uv) primitive.setAttribute('TEXCOORD_0', uv);
    if (skin) {
      primitive.setAttribute('JOINTS_0', jointsAccessor).setAttribute('WEIGHTS_0', weightsAccessor);
    }
    mesh.addPrimitive(primitive);
  }
  const node = doc.createNode(name).setMesh(mesh);
  doc.createScene(name).addChild(node);
  return { doc, hasUv, submeshes: submeshes.length };
}

/** The glb document of mesh `source` ({obj, skin?}, relative to `srcDir`). */
export function meshDocument(srcDir, source, name) {
  const skin = source.skin
    ? JSON.parse(fs.readFileSync(path.join(srcDir, source.skin), 'utf8'))
    : undefined;
  return objToDocument(fs.readFileSync(path.join(srcDir, source.obj), 'utf8'), name, skin);
}

// --- Triggers ----------------------------------------------------------------------------------

/**
 * A character's triggers keyed by the character clips the viewer plays, from the Animators its
 * folder exports (animator-controller.mjs readAnimators). Entering a state spawns the state's
 * AnimatorBehaviourPlayEffect items. The client plays a state by full path on the character's
 * Animator and every prop's alike, so a prop state's effects join the character state of the
 * same full path, under that state's clip. `placeEffect(mount, mountPoint)` (vfx-mounts.mjs
 * readVfxMounts) says where an effect of the Animator on that attachment row (null: the
 * character's own) mounts, and throws when it cannot. Triggers that cannot be placed or paired
 * are dropped into `stats`.
 */
export function cookTriggers(character, animators, effectNames, stats, { placeEffect }) {
  const byClip = {};
  const model = animators.find((animator) => animator.host === 'model');
  const characterClip = new Map((model?.states ?? []).map((state) => [state.fullPath, state.clip]));
  for (const animator of animators) {
    const mount = animator.host === 'model' ? null : animator.mount;
    for (const state of animator.states) {
      if (state.effects.length === 0) continue;
      const clip = characterClip.get(state.fullPath) ?? null;
      if (clip === null) {
        if (animator.host === 'model') stats.triggers.noClip++;
        else stats.triggers.unpaired.push(`${animator.controller}: ${state.fullPath}`);
        continue;
      }
      // An EffectItem left empty in the controller spawns nothing
      const named = state.effects.filter((e) => e.effectName);
      stats.triggers.empty += state.effects.length - named.length;
      const effects = named.flatMap((e) => {
        if (!effectNames.has(e.effectName)) stats.unresolvedEffects.add(e.effectName);
        if (e.shouldFollowMainObjRotation) stats.triggers.followMainObjRotation++;
        const mountPoint = e.mountPoint || null;
        let placement;
        try {
          placement = placeEffect(mount, mountPoint);
        } catch (error) {
          stats.triggers.unplaced.push(`${e.effectName}: ${error.message}`);
          return [];
        }
        const { animator: owner, node, socket, animatorScale } = placement;
        return [
          {
            effect: e.effectName,
            mountPoint,
            animator: owner,
            node,
            socket: socket.map(round),
            finishWhenExit: !!e.finishWhenExit,
            finishWhenTransition: !!e.finishWhenTransition,
            stationary: !!e.isStationaryPosition,
            followRotation: !!e.shouldFollowRotation,
            followScale: !!e.shouldFollowScale,
            animatorScale: animatorScale.map(round),
            screenFx: !!e.isScreenFx,
          },
        ];
      });
      const entries = (byClip[clip] ??= []);
      const entry = entries.find((candidate) => candidate.state === state.fullPath);
      if (entry) entry.effects.push(...effects);
      else entries.push({ state: state.fullPath, effects: [...effects] });
      stats.triggers.effects += effects.length;
    }
  }
  stats.triggers.states += Object.values(byClip).reduce((n, entries) => n + entries.length, 0);
  return { schemaVersion: 2, character, byClip };
}

/**
 * The effects a character's display config (`attachments/display_config.json`, the client's
 * CharacterDisplayData) plays outside its Animator: the weapon change effects
 * (CharUIModelMono.PlayWeaponChangeEffect) and the max-potential effects (LoadPotentialEffects),
 * each placed on a glb node by `placeDisplay(entry)` (vfx-mounts.mjs), with its follow flags and
 * its offset in the mount's frame; and the weapon appear / disappear effects, which are entity
 * render VFX the weapon's EntityRenderHelper plays (listed by name, not drawn yet). Entries that
 * cannot be placed are dropped into `stats`.
 */
export function cookDisplayConfig(config, effectNames, stats, { placeDisplay }) {
  const placed = (entries, label) =>
    (entries ?? []).flatMap((entry) => {
      if (!entry.name) return [];
      if (!effectNames.has(entry.name)) stats.unresolvedEffects.add(entry.name);
      let placement;
      try {
        placement = placeDisplay({
          mountType: entry.mountType ?? 0,
          decoItemIndex: entry.decoItemIndex,
          staticWeaponIndex: entry.staticWeaponIndex,
          mountPoint: entry.mountPoint || null,
        });
      } catch (error) {
        stats.triggers.unplaced.push(`${label} ${entry.name}: ${error.message}`);
        return [];
      }
      const { x = 0, y = 0, z = 0 } = entry.offset ?? {};
      return [
        {
          effect: entry.name,
          mountPoint: entry.mountPoint || null,
          animator: placement.animator,
          node: placement.node,
          socket: placement.socket.map(round),
          followRotation: !!entry.followRotation,
          followScale: !!entry.followScale,
          offset: mirrorPosition([x, y, z]),
        },
      ];
    });
  const weapon = config?.weaponConfig ?? {};
  return {
    weaponChange: placed(weapon.weaponChangeEffects, 'weapon change'),
    potential: placed(config?.potentialEffectConfig?.potentialEffects, 'potential'),
    weaponAppear: {
      effects: [...(weapon.weaponAppearEffectName ?? [])],
      duration: weapon.weaponAppearEffectDuration ?? 0,
    },
    weaponDisappear: {
      effects: [...(weapon.weaponDisappearEffectName ?? [])],
      duration: weapon.weaponDisappearEffectDuration ?? 0,
    },
  };
}

// --- Driver ------------------------------------------------------------------------------------

function listTriggerActors(src) {
  // An export may link its actor folders in, so the entries are not tested as directories
  return fs
    .readdirSync(src)
    .filter((name) => !name.startsWith('_'))
    .filter((actor) => fs.existsSync(path.join(src, actor, 'animator', 'index.json')))
    .sort();
}

export async function cookVfx({ src, out, chars = [], triggersOnly = false }) {
  const stats = createStats();
  const vfxSrc = path.join(src, '_vfx');
  const vfxOut = path.join(out, '_vfx');
  const index = JSON.parse(fs.readFileSync(path.join(vfxSrc, 'index.json'), 'utf8'));
  const effectNames = new Set(Object.keys(index.effects));
  stats.entityNames = new Set(Object.keys(index.entity ?? {}));
  stats.entityVfx = stats.entityNames.size;

  const actors = listTriggerActors(src).filter((a) => chars.length === 0 || chars.includes(a));
  const selected = Object.keys(index.effects)
    .filter(
      (name) =>
        chars.length === 0 || index.effects[name].usedBy?.some((actor) => chars.includes(actor)),
    )
    .sort();

  if (triggersOnly) selected.length = 0;
  else if (chars.length === 0) fs.rmSync(vfxOut, { recursive: true, force: true });
  fs.mkdirSync(path.join(vfxOut, 'meshes'), { recursive: true });
  fs.mkdirSync(path.join(vfxOut, 'textures'), { recursive: true });

  const meshes = new Map();
  const textures = new Set();
  const texSrc = path.join(vfxSrc, index.textures ?? 'textures');
  const texOut = path.join(vfxOut, 'textures');
  const animators = effectAnimators(readAnimators(vfxSrc));
  for (const name of selected) {
    const entry = index.effects[name];
    const prefab = parseUnityJson(fs.readFileSync(path.join(vfxSrc, entry.file), 'utf8'));
    const exported = JSON.parse(fs.readFileSync(path.join(vfxSrc, entry.preset), 'utf8'));
    const cook = new EffectCook(name, prefab, exported.materials, stats, vfxSrc);
    const effect = cook.cook();
    const animations = cookEffectAnimations(
      effect,
      animators.get(name) ?? [],
      vfxSrc,
      (k, w) => cook.drop(k, w),
      cook.scripts,
    );
    if (animations.length) {
      effect.animations = animations;
      stats.animatedEffects++;
    }
    fs.writeFileSync(path.join(vfxOut, `${name}.vfx.json`), JSON.stringify(effect));

    const { preset } = completePreset(
      { ...exported, character: name },
      null,
      texSrc,
      cook.materials,
    );
    for (const material of Object.values(preset.materials)) {
      for (const file of Object.values(material.textures ?? {})) {
        if (fs.existsSync(path.join(texSrc, file))) textures.add(file);
        else stats.texturesMissing.add(file);
      }
    }
    fs.writeFileSync(path.join(vfxOut, effect.preset), JSON.stringify(preset));
    for (const [file, source] of cook.meshes) meshes.set(file, source);
  }

  if (!triggersOnly) {
    const names = Object.keys(index.entity ?? {}).filter(
      (name) => chars.length === 0 || index.entity[name].usedBy?.some((a) => chars.includes(a)),
    );
    stats.entityCook = createEntityStats();
    if (names.length) {
      const args = { vfxSrc, vfxOut, index, texSrc, names, stats: stats.entityCook };
      for (const file of cookEntityVfx(args)) textures.add(file);
    }
  }

  const io = new NodeIO();
  for (const [file, source] of [...meshes].sort()) {
    const name = path.basename(file, '.glb');
    const { doc, hasUv } = meshDocument(vfxSrc, source, name);
    if (!hasUv) stats.meshesWithoutUv.push(name);
    fs.writeFileSync(path.join(vfxOut, file), await io.writeBinary(doc));
    stats.meshes++;
  }
  for (const file of [...textures].sort()) {
    fs.copyFileSync(path.join(texSrc, file), path.join(texOut, file));
    stats.textures++;
  }
  // The weapons' own effects join the library on a full run; they need the converted weapon
  // models, which convert.mjs writes before the effects
  if (!triggersOnly && chars.length === 0 && fs.existsSync(path.join(src, '_weapons'))) {
    await cookWeaponEffects({ src, out });
  }

  for (const actor of actors) {
    const actorOut = path.join(out, actor);
    const glbPath = path.join(actorOut, `${actor}.glb`);
    if (!fs.existsSync(glbPath)) {
      stats.triggersSkipped.push(actor);
      continue;
    }
    const mounts = await readVfxMounts({
      actorDir: path.join(src, actor),
      actor,
      glbPath,
      layoutPath: path.join(actorOut, 'attachments.json'),
    });
    stats.triggers.mountWarnings.push(...mounts.warnings.map(({ message }) => message));
    const failed = new Set(mounts.warnings.map(({ animator }) => animator));
    const placeEffect = (mount, mountPoint) => {
      const placement = mounts.place(mount, mountPoint);
      if (failed.has(placement.animator)) {
        throw new Error(`${mount}: the prop's mount frames failed the check`);
      }
      return placement;
    };
    const displayPath = path.join(src, actor, 'attachments', 'display_config.json');
    const display = fs.existsSync(displayPath)
      ? JSON.parse(fs.readFileSync(displayPath, 'utf8')).data
      : undefined;
    const placeDisplay = (entry) => {
      const placement = mounts.placeDisplay(entry);
      if (failed.has(placement.animator)) {
        throw new Error(`the prop's mount frames failed the check`);
      }
      return placement;
    };
    fs.writeFileSync(
      path.join(actorOut, 'vfx.json'),
      JSON.stringify(
        {
          ...cookTriggers(actor, readAnimators(path.join(src, actor)), effectNames, stats, {
            placeEffect,
          }),
          displayConfig: cookDisplayConfig(display, effectNames, stats, { placeDisplay }),
        },
        null,
        2,
      ),
    );
    stats.triggers.actors++;
  }

  printReport(stats);
  return stats;
}

function parseArgs(argv) {
  const args = { chars: [] };
  for (let i = 2; i < argv.length; i++) {
    if (argv[i] === '--src') args.src = argv[++i];
    else if (argv[i] === '--out') args.out = argv[++i];
    else if (argv[i] === '--chars') args.chars = argv[++i].split(',');
    else if (argv[i] === '--triggers-only') args.triggersOnly = true;
  }
  if (!args.src) {
    console.error(
      'Usage: node scripts/hgrp/vfx.mjs --src <export-root> [--out <dir>] [--chars a,b] [--triggers-only]',
    );
    process.exit(1);
  }
  args.out ??= path.join(repoRoot, 'packages/web-client/assets/hgrp');
  return args;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await cookVfx(parseArgs(process.argv));
}
