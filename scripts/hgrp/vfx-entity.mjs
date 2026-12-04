/**
 * Entity render VFX cook: the export's EntityVFX assets (`_vfx/entity/<name>.json`) into the
 * engine's format (packages/renderer/src/assets/vfx/entityTypes.ts).
 *
 *   node scripts/hgrp/vfx-entity.mjs --src <export-root> [--out <hgrp root>] [--names a,b]
 *
 * Writes into the hgrp asset root:
 *
 *   _vfx/entity/<name>.entity.json   EntityVfxFile: the controller data, curves sampled
 *   _vfx/entity/<name>.preset.json   an additive effect's material (material-preset.mjs)
 *   _vfx/textures/*.png              the textures those presets reference
 *
 * cookVfx (vfx.mjs) runs it as part of a full cook; run standalone it touches only these
 * files. Four of the asset's controller kinds are cooked (dissolve, additive, setParams,
 * afterImage), the rest are reported.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { completePreset } from './material-preset.mjs';
import {
  evaluateGradientStored,
  num,
  parseUnityJson,
  round,
  sampleCurve,
  VFX_CURVE_SAMPLES,
} from './vfx-curves.mjs';

// The m_Script PathID of each EntityVFX data class (strings: they exceed 2^53)
export const ENTITY_VFX_KINDS = {
  '3275400049432827825': 'dissolve',
  '5259139620705394962': 'additive',
  '-1791424526969735750': 'setParams',
  '1559576846502972643': 'afterImage',
};

// ShaderPropertyType, as EntityVFXCurveData.propertyType stores it
const PROPERTY_COLOR = 0;
const PROPERTY_VECTOR = 1;
const PROPERTY_FLOAT = 2;
const PROPERTY_RANGE = 3;
const PROPERTY_TEXTURE = 4;
const PROPERTY_INT = 5;

const flag = (value) => value === 1 || value === true;

// An AnimationCurve over the schedule [0, 1]. A missing or empty curve evaluates to 0 in the
// client (AnimationCurve.Evaluate of no keys, or the controllers' null check).
export function bakeCurve(curve) {
  if (!curve?.m_Curve?.length) return { kind: 'const', value: 0 };
  const samples = sampleCurve(curve);
  if (samples.every((v) => v === samples[0])) return { kind: 'const', value: samples[0] };
  return { kind: 'curve', samples, scale: 1 };
}

const constOrCurve = (samples) =>
  samples.every((v) => v === samples[0])
    ? { kind: 'const', value: samples[0] }
    : { kind: 'curve', samples, scale: 1 };

// EntityVFXUtils.Evaluate's Color: Gradient.Evaluate (the stored values, unconverted) times
// colorIntensity, all four channels, written as a vector
function colorCurves(source) {
  const intensity = num(source.colorIntensity);
  const samples = [];
  for (let i = 0; i < VFX_CURVE_SAMPLES; i++) {
    samples.push(evaluateGradientStored(source.gradient, i / (VFX_CURVE_SAMPLES - 1)));
  }
  return [0, 1, 2, 3].map((c) => constOrCurve(samples.map((rgba) => round(rgba[c] * intensity))));
}

const mirrorDirection = ({ x, y, z }) => [round(-num(x)), round(num(y)), round(num(z))];
const vec4 = ({ x, y, z, w }) => [x, y, z, w].map((v) => round(num(v)));
const rgba = ({ r, g, b, a }) => [r, g, b, a].map((v) => round(num(v)));

function cutoffOf(data) {
  if (!flag(data.useCutoffPosY)) return null;
  return {
    autoBounds: flag(data.useCutoffPosYAutoBounds),
    absoluteBounds: round(num(data.cutoffPosYAbsoluteBounds)),
    localDirection: flag(data.useCutoffLocalDirection),
    direction: mirrorDirection(data.cutoffDirection),
  };
}

function timingOf(data) {
  return {
    useScaledTime: flag(data.useScaledTime),
    loop: flag(data.loop),
    duration: round(num(data.duration)),
    useLoopCurve: flag(data.useLoopCurve),
    loopDuration: round(num(data.loopDuration)),
    useEndCurve: flag(data.useEndCurve),
    endDuration: round(num(data.endDuration)),
  };
}

// EntityVFXUtils.Evaluate's property types. A Color curve evaluates to a vector; with
// colorMode 1 the set-params controller multiplies it into the material's own value
// (SetVectorToAllMaterial's multiplyFromSource), which the port does not reproduce.
export function customCurve(source, unsupported) {
  const property = source.propertyName;
  const four = () =>
    [source.curveX, source.curveY, source.curveZ, source.curveW].map((c) => bakeCurve(c?.curve));
  switch (source.propertyType) {
    case PROPERTY_FLOAT:
    case PROPERTY_INT:
      return { property, kind: 'float', curve: bakeCurve(source.curve?.curve) };
    case PROPERTY_RANGE: {
      const limit = source.curve?.rangeLimit;
      return {
        property,
        kind: 'float',
        curve: bakeCurve(source.curve?.curve),
        range: [round(num(limit.x)), round(num(limit.y))],
      };
    }
    case PROPERTY_VECTOR:
      return { property, kind: 'vector', curves: four() };
    case PROPERTY_TEXTURE:
      return { property, kind: 'textureST', curves: four() };
    case PROPERTY_COLOR:
      if (source.colorMode === 1) unsupported.push(`customCurve ${property} (multiplyFromSource)`);
      return { property, kind: 'vector', curves: colorCurves(source) };
    default:
      unsupported.push(`customCurve ${property} (property type ${source.propertyType})`);
      return null;
  }
}

const customCurves = (list, unsupported) =>
  (list ?? []).map((c) => customCurve(c, unsupported)).filter(Boolean);

export function cookDissolve(name, data) {
  const unsupported = [];
  const textureRef = data.dissolveTexture;
  if (textureRef && String(textureRef.m_PathID) !== '0') {
    unsupported.push('dissolveTexture (cross-file reference the export leaves unresolved)');
  }
  if (flag(data.stopShadowCasting)) unsupported.push('stopShadowCasting');
  return {
    kind: 'dissolve',
    name,
    priority: data.priorityType,
    rendererMask: data.rendererMask,
    allowSimultaneous: flag(data.allowSimultaneous),
    ...timingOf(data),
    cutoff: cutoffOf(data),
    uvSet: data.uvSet,
    cutoffUseDissolve: round(num(data.cutoffUseDissolve)),
    dissolveTexture: null,
    dissolveTextureST: vec4(data.dissolveTextureTillingOffset),
    edgeSharp: round(num(data.dissolveEdgeSharp)),
    emissiveColor: rgba(data.dissolveEmissiveColor),
    emissiveEdge: round(num(data.dissolveEmissiveEdge)),
    useLocalScreenUV: flag(data.useLocalScreenUV),
    start: {
      dissolve: bakeCurve(data.dissolveValueCurve),
      cutoff: bakeCurve(data.cutoffPosYCurve),
    },
    loopCurves: {
      dissolve: bakeCurve(data.dissolveValueLoopCurve),
      cutoff: bakeCurve(data.cutoffPosYLoopCurve),
    },
    end: {
      dissolve: bakeCurve(data.dissolveValueEndCurve),
      cutoff: bakeCurve(data.cutoffPosYEndCurve),
    },
    unsupported,
  };
}

// `material` is the material's name, `presetMaterial` its preset entry
export function cookAdditive(name, data, material, presetMaterial) {
  const unsupported = [];
  if (flag(data.useColorTexture)) unsupported.push(`useColorTexture (${data.colorTextureName})`);
  if (flag(data.useAddictiveProperties) && data.addictiveVectorProperties?.length) {
    unsupported.push('addictiveVectorProperties');
  }
  return {
    kind: 'additive',
    name,
    priority: data.priorityType,
    rendererMask: data.rendererMask,
    ...timingOf(data),
    cutoff: cutoffOf(data),
    preset: `${name}.preset.json`,
    material,
    enableVertColorIfMeshHasVFXVertColor: flag(data.enableVertColorIfMeshHasVFXVertColor),
    vertColorFromPreset: presetMaterial?.floats?._DisableVertColor === 0,
    useDissolveCurve: flag(data.useDissolveCurve),
    useScanCurve: flag(data.useScanCurve),
    useStartCurve: flag(data.useStartCurve),
    start: {
      opacity: bakeCurve(data.opacityCurve),
      dissolve: bakeCurve(data.dissolveCurve),
      scan: bakeCurve(data.scanCurve),
      cutoff: bakeCurve(data.cutoffPosYCurve),
      custom: customCurves(data.customCurves, unsupported),
    },
    loopCurves: {
      opacity: bakeCurve(data.loopCurve),
      dissolve: bakeCurve(data.dissolveLoopCurve),
      custom: customCurves(data.customLoopCurves, unsupported),
    },
    end: {
      opacity: bakeCurve(data.endCurve),
      dissolve: bakeCurve(data.dissolveEndCurve),
      custom: customCurves(data.customEndCurves, unsupported),
    },
    unsupported,
  };
}

// EntityVFXSetParamsController: writes its curves into the materials of the selected
// renderers (floats into every renderer's), where they stay after it stops unless it restores
// them. Its start and end curves are always on (useStartCurve / useEndCurve are true).
export function cookSetParams(name, data) {
  const unsupported = [];
  if (flag(data.useDitherAlphaCurve)) unsupported.push('ditherAlphaCurve');
  // _UpdateCurveList writes vectors and floats; a texture curve only logs an error
  const curves = (list) =>
    customCurves(list, unsupported).filter((c) => {
      if (c.kind !== 'textureST') return true;
      unsupported.push(`customCurve ${c.property} (texture, not written by set-params)`);
      return false;
    });
  return {
    kind: 'setParams',
    name,
    priority: data.priorityType,
    rendererMask: data.rendererMask,
    ...timingOf(data),
    useLoopCurve: flag(data.useLoopCurve) && num(data.loopDuration) > 0,
    useEndCurve: true,
    cutoff: null,
    restoreOnStop: flag(data.restoreMaterialPropertiesOnStop),
    start: curves(data.customCurves),
    loopCurves: curves(data.customLoopCurves),
    end: curves(data.customEndCurves),
    unsupported,
  };
}

// EntityVFXAfterImageController: ghosts of the entity's renderers in `material`. The outline
// and depth-only ghost materials are not drawn by the port.
export function cookAfterImage(name, data, material) {
  const unsupported = [];
  if (String(data.materialOutline?.m_PathID ?? '0') !== '0') unsupported.push('materialOutline');
  if (String(data.depthOnlyMaterial?.m_PathID ?? '0') !== '0') {
    unsupported.push('depthOnlyMaterial');
  }
  return {
    kind: 'afterImage',
    name,
    // The asset has no priority, no loop or end curves: its Start runs the captures, its
    // Ending waits out the ghosts
    priority: 0,
    rendererMask: data.rendererMask,
    useScaledTime: flag(data.useScaledTime),
    loop: flag(data.loop),
    duration: round(num(data.duration)),
    useLoopCurve: false,
    loopDuration: 0,
    useEndCurve: false,
    endDuration: 0,
    cutoff: null,
    timeMode: data.timeMode,
    timeInterval: round(num(data.timeInterval)),
    timeBurst: (data.timeBurst ?? []).map((t) => round(num(t))),
    lifeTime: round(num(data.lifeTime)),
    preset: `${name}.preset.json`,
    material,
    opacity: bakeCurve(data.opacityCurve),
    dissolve: bakeCurve(data.dissolveCurve),
    custom: customCurves(data.customCurves, unsupported),
    unsupported,
  };
}

export function createEntityStats() {
  return {
    kinds: {},
    unsupportedKinds: {},
    unsupported: {},
    missingMaterial: [],
    texturesMissing: new Set(),
    textures: new Set(),
  };
}

/**
 * Cooks the named entity effects (all of the index when `names` is empty) into
 * `<vfxOut>/entity/`; returns the texture files their presets reference, for the caller to
 * copy from `texSrc` into `_vfx/textures/`.
 */
export function cookEntityVfx({ vfxSrc, vfxOut, index, texSrc, names = [], stats }) {
  const entries = index.entity ?? {};
  const selected = Object.keys(entries)
    .filter((name) => names.length === 0 || names.includes(name))
    .sort();
  const entityOut = path.join(vfxOut, 'entity');
  fs.mkdirSync(entityOut, { recursive: true });

  for (const name of selected) {
    const entry = entries[name];
    const source = parseUnityJson(fs.readFileSync(path.join(vfxSrc, entry.file), 'utf8'));
    const kind =
      ENTITY_VFX_KINDS[source.data.m_Script.m_PathID] ?? `script ${source.data.m_Script.m_PathID}`;
    const data = source.data.data;
    let effect;
    if (kind === 'dissolve') {
      effect = cookDissolve(name, data);
    } else if (kind === 'setParams') {
      effect = cookSetParams(name, data);
    } else if (kind === 'additive' || kind === 'afterImage') {
      // Both draw a material of the effect's own, written beside it
      const material = source.materials?.[data.material?.m_PathID];
      const exported = JSON.parse(fs.readFileSync(path.join(vfxSrc, entry.preset), 'utf8'));
      if (!material || !exported.materials?.[material]) {
        stats.missingMaterial.push(name);
        continue;
      }
      const { preset } = completePreset(
        { ...exported, character: name },
        null,
        texSrc,
        new Set([material]),
      );
      for (const file of Object.values(preset.materials[material].textures ?? {})) {
        if (fs.existsSync(path.join(texSrc, file))) stats.textures.add(file);
        else stats.texturesMissing.add(file);
      }
      fs.writeFileSync(path.join(entityOut, `${name}.preset.json`), JSON.stringify(preset));
      effect =
        kind === 'additive'
          ? cookAdditive(name, data, material, preset.materials[material])
          : cookAfterImage(name, data, material);
    } else {
      (stats.unsupportedKinds[kind] ??= []).push(name);
      continue;
    }
    stats.kinds[kind] = (stats.kinds[kind] ?? 0) + 1;
    for (const reason of effect.unsupported) {
      const key = reason.replace(/ \(.*\)$/, '');
      stats.unsupported[key] = (stats.unsupported[key] ?? 0) + 1;
    }
    fs.writeFileSync(
      path.join(entityOut, `${name}.entity.json`),
      JSON.stringify({ schemaVersion: 1, effect }),
    );
  }
  return stats.textures;
}

export function printEntityReport(stats) {
  console.log('[vfx-entity] cooked:', JSON.stringify(stats.kinds));
  for (const [kind, names] of Object.entries(stats.unsupportedKinds)) {
    console.log(`[vfx-entity] unsupported kind ${kind} (${names.length}): ${names.join(', ')}`);
  }
  for (const [reason, count] of Object.entries(stats.unsupported)) {
    console.log(`[vfx-entity] unsupported field ${reason}: ${count} effects`);
  }
  if (stats.missingMaterial.length) {
    console.log(`[vfx-entity] no material: ${stats.missingMaterial.join(', ')}`);
  }
  if (stats.texturesMissing.size) {
    console.log(`[vfx-entity] textures missing: ${[...stats.texturesMissing].join(', ')}`);
  }
}

function parseArgs(argv) {
  const args = { names: [] };
  for (let i = 2; i < argv.length; i++) {
    if (argv[i] === '--src') args.src = argv[++i];
    else if (argv[i] === '--out') args.out = argv[++i];
    else if (argv[i] === '--names') args.names = argv[++i].split(',');
  }
  if (!args.src) {
    console.error(
      'Usage: node scripts/hgrp/vfx-entity.mjs --src <export-root> [--out <dir>] [--names a,b]',
    );
    process.exit(1);
  }
  const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
  args.out ??= path.join(repoRoot, 'packages/web-client/assets/hgrp');
  return args;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { src, out, names } = parseArgs(process.argv);
  const vfxSrc = path.join(src, '_vfx');
  const vfxOut = path.join(out, '_vfx');
  const index = JSON.parse(fs.readFileSync(path.join(vfxSrc, 'index.json'), 'utf8'));
  const texSrc = path.join(vfxSrc, index.textures ?? 'textures');
  const stats = createEntityStats();
  const textures = cookEntityVfx({ vfxSrc, vfxOut, index, texSrc, names, stats });
  fs.mkdirSync(path.join(vfxOut, 'textures'), { recursive: true });
  for (const file of [...textures].sort()) {
    const target = path.join(vfxOut, 'textures', file);
    if (!fs.existsSync(target)) fs.copyFileSync(path.join(texSrc, file), target);
  }
  printEntityReport(stats);
}
