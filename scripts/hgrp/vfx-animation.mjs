/**
 * The clips an effect prefab's own Animators play, cooked into VfxEffect.animations.
 *
 * An Animator on an effect starts in its controller's default state when the effect spawns and
 * plays that state's clip (an override controller's swap applied). The export writes the clip
 * as an FBX of the effect's hierarchy (`_vfx/<row.clips>/`, fbx-anim.mjs; the FBX frame is the
 * engine's, as the cooked nodes are) and the curves an FBX cannot hold — GameObject activity,
 * material properties — into its `.curves.json`. A clip binds by path below the Animator's
 * object, so a clip node maps to the effect node at the same path below the object of that
 * name; the FBX may root the hierarchy higher (the effect root) or under a sibling prefab
 * that shares the clip, and the object is found by name in both.
 *
 * Only what the viewer draws is kept: a track on a node that is not on the node chain of a
 * particle system, a mesh renderer, a skinned renderer's bone or a VFXSceneDark is left out, as
 * is a channel that stays at the node's rest value.
 *
 * A VFXSceneDark's field curves (MonoBehaviour curves, the field named by the CRC32 of its
 * property path, the component by its MonoScript) become the `sceneDark` channel of its node.
 *
 * A renderer's material curves (`material.<property>` on a MeshRenderer / SkinnedMeshRenderer)
 * become the `material` channel of the renderer's node: Unity writes them through the
 * renderer's property block, so they reach every material of that renderer. The export splits
 * a vector into one curve per component (materialPart 0..3, x..w) and stores a float at part
 * 8; a vector must arrive whole, since the property block replaces all four components.
 */

import fs from 'node:fs';
import path from 'node:path';
import { crc32 } from 'node:zlib';
import { fbxClipEvaluator } from './fbx-anim.mjs';
import { readFbx } from './fbx-read.mjs';

const EPSILON = 1e-5;
const MATERIAL_RENDERERS = new Set(['MeshRenderer', 'SkinnedMeshRenderer']);
const RENDERERS = new Set([...MATERIAL_RENDERERS, 'ParticleSystemRenderer']);
const FLOAT_PART = 8;
const round = (value) => Math.round(value * 1e5) / 1e5;
// A MonoBehaviour field's curve names its field by the CRC32 of its property path
const SCENE_DARK_FIELDS = new Map(
  [
    ['_sceneDark', 'dark'],
    ['_sceneDarkColor.r', 'color.0'],
    ['_sceneDarkColor.g', 'color.1'],
    ['_sceneDarkColor.b', 'color.2'],
    ['_sceneSaturation', 'saturation'],
    ['m_Enabled', 'enabled'],
  ].map(([field, channel]) => [crc32(field), channel]),
);

/** The Animator rows (animator-controller.mjs readAnimators) of `_vfx`, by effect name. */
export function effectAnimators(rows) {
  const byEffect = new Map();
  for (const row of rows) {
    if ((row.host !== 'effect' && row.host !== 'effectAnimation') || !row.effect) continue;
    if (!byEffect.has(row.effect)) byEffect.set(row.effect, []);
    byEffect.get(row.effect).push(row);
  }
  return byEffect;
}

/**
 * The cooked effect's animations from its Animator rows; problems are recorded through
 * `drop(kind, where)` (the effect cook's unsupported list). `scripts`: the effect's MonoScript
 * PathIDs by script class (EffectCook.scripts), which a MonoBehaviour field's curve names.
 */
export function cookEffectAnimations(effect, rows, vfxSrc, drop, scripts = new Map()) {
  const animations = [];
  for (const row of rows) {
    const where = row.gameObject ?? row.controller;
    for (const kind of row.unsupported ?? []) drop(kind, where);
    const animation = cookAnimator(effect, row, vfxSrc, drop, scripts);
    if (animation) animations.push(animation);
  }
  return animations;
}

// The row's animation; null when it animates nothing drawn, undefined when its clip could not
// be read (reported through `drop`)
function cookAnimator(effect, row, vfxSrc, drop, scripts) {
  const where = row.gameObject ?? row.controller;
  const state = row.states.find((s) => s.fullPath === row.defaultState);
  if (!state?.clip) {
    drop('animatorClip:noClip', where);
    return undefined;
  }
  const dir = path.join(vfxSrc, row.clips ?? '');
  const manifestFile = path.join(dir, 'manifest.json');
  const entry = fs.existsSync(manifestFile)
    ? JSON.parse(fs.readFileSync(manifestFile, 'utf8')).clips.find((c) => c.name === state.clip)
    : undefined;
  // A clip that drives no transform has curves alone (`file` null)
  if (!entry || entry.status !== 'ok' || (!entry.file && !entry.curvesFile)) {
    drop(`animatorClip:${entry?.status ?? 'notExported'}`, where);
    return undefined;
  }

  const evaluator = entry.file ? fbxClipEvaluator(readFbx(path.join(dir, entry.file))) : null;
  const fbxAnchor = evaluator ? findByName(evaluator.roots, row.gameObject) : null;
  const effectAnchor = effect.nodes.findIndex((node) => node.name === row.gameObject);
  if ((evaluator && !fbxAnchor) || effectAnchor < 0) {
    drop('animatorClip:objectNotFound', where);
    return undefined;
  }
  const byPath = effectPaths(effect, effectAnchor);
  const drawn = drawnChains(effect);
  const renderers = new Set(effect.meshRenderers.map((renderer) => renderer.node));
  const systems = new Set(effect.systems.map((system) => system.node));
  const sceneDarks = new Set((effect.sceneDarks ?? []).map((sceneDark) => sceneDark.node));
  const materialParts = new Map();
  const sceneDarkParts = new Map();

  const rate = entry.sampleRate || 30;
  const frames = Math.max(1, Math.round(entry.stopTime * rate) + 1);
  const tracks = new Map();
  const trackOf = (node) => {
    if (!tracks.has(node)) tracks.set(node, { node });
    return tracks.get(node);
  };

  let unmapped = 0;
  for (const id of evaluator?.driven ?? []) {
    const relative = pathBelow(evaluator.nodes.get(id), fbxAnchor);
    const node = relative === undefined ? undefined : byPath.get(relative);
    if (node === undefined) {
      unmapped++;
      continue;
    }
    if (!drawn.has(node)) continue;
    const channels = sampleNode(evaluator, id, effect.nodes[node], rate, frames);
    if (Object.keys(channels).length) Object.assign(trackOf(node), channels);
  }
  if (unmapped) drop(`animatorClip:unmappedNodes(${unmapped})`, where);

  if (entry.curvesFile) {
    // MonoScript PathIDs are 64-bit: kept as strings, as parseUnityJson keeps m_PathID
    const curves = JSON.parse(
      fs
        .readFileSync(path.join(dir, entry.curvesFile), 'utf8')
        .replace(/("script"\s*:\s*)(-?\d+)/g, '$1"$2"'),
    );
    for (const curve of curves.otherCurves ?? []) {
      if (curve.typeID === 'GameObject' && curve.attributeName === 'm_IsActive') {
        const node = byPath.get(curve.pathName ?? '');
        if (node === undefined || !drawn.has(node)) continue;
        trackOf(node).active = resample(curve.values, curves.sampleRate, rate, frames).map((v) =>
          v >= 0.5 ? 1 : 0,
        );
      } else if (RENDERERS.has(curve.typeID) && curve.attributeName === 'm_Enabled') {
        const node = byPath.get(curve.pathName ?? '');
        const owners = curve.typeID === 'ParticleSystemRenderer' ? systems : renderers;
        if (node === undefined || !owners.has(node)) continue;
        trackOf(node).enabled = resample(curve.values, curves.sampleRate, rate, frames).map((v) =>
          v >= 0.5 ? 1 : 0,
        );
      } else if (
        MATERIAL_RENDERERS.has(curve.typeID) &&
        curve.attributeName?.startsWith('material.')
      ) {
        const node = byPath.get(curve.pathName ?? '');
        if (node === undefined || !renderers.has(node)) continue;
        const values = resample(curve.values, curves.sampleRate, rate, frames).map(round);
        const property = curve.attributeName.slice('material.'.length);
        const parts = materialParts.get(node) ?? materialParts.set(node, new Map()).get(node);
        if (!parts.has(property)) parts.set(property, new Map());
        parts.get(property).set(curve.materialPart, values);
      } else if (curve.typeID === 'MonoBehaviour' && scripts.get(curve.script) === 'VFXSceneDark') {
        const node = byPath.get(curve.pathName ?? '');
        const channel = SCENE_DARK_FIELDS.get(curve.attribute);
        if (node === undefined || !sceneDarks.has(node)) continue;
        if (!channel) {
          drop(`animatorClip:VFXSceneDark.${curve.attribute}`, where);
          continue;
        }
        const parts = sceneDarkParts.get(node) ?? sceneDarkParts.set(node, new Map()).get(node);
        parts.set(channel, resample(curve.values, curves.sampleRate, rate, frames).map(round));
      } else {
        drop(`animatorClip:${curve.typeID}.${curve.attributeName}`, where);
      }
    }
  }
  for (const [node, parts] of sceneDarkParts) {
    const rest = effect.sceneDarks.find((sceneDark) => sceneDark.node === node);
    const channels = {};
    if (parts.has('dark')) channels.dark = parts.get('dark');
    if (parts.has('saturation')) channels.saturation = parts.get('saturation');
    if (parts.has('enabled'))
      channels.enabled = parts.get('enabled').map((v) => (v >= 0.5 ? 1 : 0));
    if ([0, 1, 2].some((c) => parts.has(`color.${c}`))) {
      // A colour component the clip leaves alone keeps its authored value
      const color = [];
      for (let i = 0; i < frames; i++) {
        for (let c = 0; c < 3; c++) color.push(parts.get(`color.${c}`)?.[i] ?? rest.color[c]);
      }
      channels.color = color;
    }
    if (Object.keys(channels).length) trackOf(node).sceneDark = channels;
  }
  for (const [node, properties] of materialParts) {
    for (const [property, parts] of properties) {
      const material = (trackOf(node).material ??= {});
      if (parts.size === 1 && parts.has(FLOAT_PART)) {
        (material.floats ??= {})[property] = parts.get(FLOAT_PART);
      } else if ([0, 1, 2, 3].every((part) => parts.has(part)) && parts.size === 4) {
        const vector = [];
        for (let i = 0; i < frames; i++) for (let c = 0; c < 4; c++) vector.push(parts.get(c)[i]);
        (material.vectors ??= {})[property] = vector;
      } else {
        drop(`animatorClip:materialParts(${[...parts.keys()].join(',')}).${property}`, where);
      }
    }
  }

  if (tracks.size === 0) return null;
  return {
    clip: state.clip,
    rate,
    frames,
    loop: state.loop,
    speed: state.speed,
    tracks: [...tracks.values()],
  };
}

function findByName(roots, name) {
  const queue = [...roots];
  while (queue.length) {
    const node = queue.shift();
    if (node.name === name) return node;
    queue.push(...node.children);
  }
  return undefined;
}

// The path of `node` below `anchor` ('' for the anchor itself), undefined when not below it
function pathBelow(node, anchor) {
  const names = [];
  for (let n = node; n; n = n.parent) {
    if (n === anchor) return names.reverse().join('/');
    names.push(n.name);
  }
  return undefined;
}

// Effect node index by path below the anchor node; the first of equal paths wins
function effectPaths(effect, anchor) {
  const byPath = new Map();
  const pathOf = (index) => {
    const names = [];
    for (let n = index, guard = 0; n >= 0 && guard <= effect.nodes.length; guard++) {
      if (n === anchor) return names.reverse().join('/');
      names.push(effect.nodes[n].name);
      n = effect.nodes[n].parent;
    }
    return undefined;
  };
  effect.nodes.forEach((_, index) => {
    const p = pathOf(index);
    if (p !== undefined && !byPath.has(p)) byPath.set(p, index);
  });
  return byPath;
}

// Every node on the chain of a particle system, a drawn mesh renderer or a scene darkening
function drawnChains(effect) {
  const nodes = new Set();
  const starts = [
    ...effect.systems.map((system) => system.node),
    ...(effect.sceneDarks ?? []).map((sceneDark) => sceneDark.node),
    ...effect.meshRenderers.flatMap((renderer) => [renderer.node, ...(renderer.skin?.bones ?? [])]),
  ];
  for (const start of starts) {
    for (let n = start; n >= 0 && !nodes.has(n); n = effect.nodes[n].parent) nodes.add(n);
  }
  return nodes;
}

function sampleNode(evaluator, id, rest, rate, frames) {
  const t = [0, 0, 0];
  const r = [0, 0, 0, 1];
  const s = [1, 1, 1];
  const position = [];
  const rotation = [];
  const scale = [];
  for (let i = 0; i < frames; i++) {
    evaluator.localAt(id, i / rate, t, r, s);
    // Keep consecutive quaternions in one hemisphere, so interpolation takes the short way
    const k = rotation.length - 4;
    const flip =
      k >= 0 &&
      rotation[k] * r[0] +
        rotation[k + 1] * r[1] +
        rotation[k + 2] * r[2] +
        rotation[k + 3] * r[3] <
        0;
    position.push(...t.map(round));
    rotation.push(...r.map((v) => round(flip ? -v : v)));
    scale.push(...s.map(round));
  }
  const channels = {};
  if (!constantAt(position, rest.position)) channels.position = position;
  if (!constantAt(rotation, rest.rotation, true)) channels.rotation = rotation;
  if (!constantAt(scale, rest.scale)) channels.scale = scale;
  return channels;
}

// Every frame equals `value` (a quaternion compares up to sign)
function constantAt(values, value, quaternion = false) {
  const n = value.length;
  for (let i = 0; i < values.length; i += n) {
    let same = true;
    let negated = quaternion;
    for (let c = 0; c < n; c++) {
      same &&= Math.abs(values[i + c] - value[c]) < EPSILON;
      negated &&= Math.abs(values[i + c] + value[c]) < EPSILON;
    }
    if (!same && !negated) return false;
  }
  return true;
}

// Values sampled at `from` Hz, read at `to` Hz (the frame at or before each time)
function resample(values, from, to, frames) {
  const out = [];
  for (let i = 0; i < frames; i++) {
    const j = Math.min(values.length - 1, Math.floor((i / to) * from + 1e-6));
    out.push(values[Math.max(0, j)]);
  }
  return out;
}
