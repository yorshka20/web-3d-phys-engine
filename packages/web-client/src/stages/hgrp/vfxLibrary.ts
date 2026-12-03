import type { ParticleEffectResources } from '@ecs/systems/rendering/particles/ParticleEffectSimulation';
import type { GLTFModel } from '@renderer/assets/GltfModel';
import type { VfxEffect } from '@renderer/assets/vfx/types';
import {
  createHGRPMaterialFromPreset,
  type HGRPPreset,
  type HGRPPresetMaterial,
  hgrpTextureAssetId,
} from '@renderer/material/hgrp/descriptor';
import { hgrpParticleVariantForShader } from '@renderer/material/hgrp/particle';
import { WebGPUMaterialDescriptor } from '@renderer/material/types';
import { AssetLoader } from '@renderer/webGPU/core/AssetLoader';
import { assetRegistry } from '@renderer/webGPU/core/AssetRegistry';

import { type HGRPAssetManifest, hgrpAssetKind } from './assetManifest';

// The cooked effect library (`<hgrp root>/_vfx/`, scripts/hgrp/vfx.mjs) as the particle
// simulation consumes it: an effect with everything its renderers draw with resolved — its
// materials built from its preset, their textures and its meshes registered. A material whose
// shader has an HGRP particle path becomes the HGRP material the character stages build from
// the same preset format; any other effect shader goes through a stand-in adapter onto
// `particle_unlit` and is reported as such: what that adapter cannot express is reported, not
// guessed. Everything is loaded once per page and shared by every instance of an effect.

const VFX_ROOT = '_vfx/';
// Unity BlendMode enum values (UnityEngine.Rendering.BlendMode)
const BLEND_ONE = 1;
const BLEND_SRC_ALPHA = 5;
const BLEND_ONE_MINUS_SRC_ALPHA = 10;
// Unity CullMode.Back
const CULL_BACK = 2;

export interface VfxLibrary {
  manifestUrl: string;
  manifest: HGRPAssetManifest;
  // Every effect the manifest publishes, by name
  effects: string[];
  // Loads by effect name, shared by every caller
  readonly loads: Map<string, Promise<LoadedVfxEffect>>;
}

export interface VfxMaterialReport {
  standInMaterials: string[]; // `<material>: <shader>`, drawn by the particle_unlit stand-in
  unmappedMaterials: string[]; // `<material>: <why>`
  missingTextures: string[]; // referenced by a material, not in the asset manifest
}

export interface LoadedVfxEffect {
  effect: VfxEffect;
  resources: ParticleEffectResources;
  materials: VfxMaterialReport;
}

export function createVfxLibrary(manifest: HGRPAssetManifest, manifestUrl: string): VfxLibrary {
  const effects = Object.keys(manifest.files)
    .filter((path) => hgrpAssetKind(path) === 'vfxEffect')
    .map((path) => path.slice(VFX_ROOT.length, -'.vfx.json'.length))
    .sort();
  return { manifestUrl, manifest, effects, loads: new Map() };
}

/** `name` with its resources, loaded on first use. A failed load is retried on the next ask. */
export function loadVfxEffect(library: VfxLibrary, name: string): Promise<LoadedVfxEffect> {
  let load = library.loads.get(name);
  if (!load) {
    load = (async () => {
      const effect = await fetchJson<VfxEffect>(vfxUrl(library, `${name}.vfx.json`));
      const preset = await fetchJson<HGRPPreset>(vfxUrl(library, effect.preset));
      const { resources, materials } = await resolveResources(library, effect, preset);
      return { effect, resources, materials };
    })();
    load.catch(() => library.loads.delete(name));
    library.loads.set(name, load);
  }
  return load;
}

function vfxUrl(library: VfxLibrary, path: string): string {
  const file = library.manifest.files[VFX_ROOT + path];
  if (!file) throw new Error(`${VFX_ROOT}${path} is not in the asset manifest`);
  return new URL(file, library.manifestUrl).href;
}

async function fetchJson<T>(url: string): Promise<T> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${url}: HTTP ${response.status}`);
  return (await response.json()) as T;
}

async function resolveResources(
  library: VfxLibrary,
  effect: VfxEffect,
  preset: HGRPPreset,
): Promise<{ resources: ParticleEffectResources; materials: VfxMaterialReport }> {
  const used = new Set<string>();
  const meshes = new Set<string>();
  const shapeMeshes = new Set<string>();
  for (const system of effect.systems) {
    if (system.renderer.material) used.add(system.renderer.material);
    if (system.renderer.mode === 'mesh' && system.renderer.mesh) meshes.add(system.renderer.mesh);
    if (system.shape?.type === 'mesh' && system.shape.mesh) shapeMeshes.add(system.shape.mesh);
  }

  const resources: ParticleEffectResources = { materials: {}, meshes: {}, shapeMeshes: {} };
  const report: VfxMaterialReport = {
    standInMaterials: [],
    unmappedMaterials: [],
    missingTextures: [],
  };
  await Promise.all(
    [...used].map(async (name) => {
      const source = preset.materials[name];
      if (!source) {
        report.unmappedMaterials.push(`${name}: not in the preset`);
        return;
      }
      const textures = await loadMaterialTextures(library, preset.character, source, report);
      if (hgrpParticleVariantForShader(source.shader)) {
        const material = createHGRPMaterialFromPreset(preset.character, name, {
          ...source,
          textures,
        });
        resources.materials[name] = { material, materialKey: material.materialKey };
        return;
      }
      const standIn = vfxStandInMaterial(preset.character, source, textures);
      if ('why' in standIn) {
        report.unmappedMaterials.push(`${name}: ${source.shader}, ${standIn.why}`);
        return;
      }
      resources.materials[name] = {
        material: standIn,
        materialKey: `vfx_standin:${effect.preset}:${name}`,
      };
      report.standInMaterials.push(`${name}: ${source.shader}`);
    }),
  );
  await Promise.all(
    [...meshes].map(async (file) => {
      const geometry = (await loadVfxMesh(library, file)).meshes[0]?.primitives[0]?.geometry;
      if (geometry) resources.meshes![file] = { geometryId: vfxMeshAssetId(file), geometry };
    }),
  );
  await Promise.all(
    [...shapeMeshes].map(async (file) => {
      const geometry = (await loadVfxMesh(library, file)).meshes[0]?.primitives[0]?.geometry;
      if (!geometry) return;
      const stride = geometry.vertices.length / geometry.vertexCount;
      const positions = new Float32Array(geometry.vertexCount * 3);
      for (let i = 0; i < geometry.vertexCount; i++) {
        positions.set(geometry.vertices.subarray(i * stride, i * stride + 3), i * 3);
      }
      resources.shapeMeshes![file] = { positions, indices: geometry.indices };
    }),
  );
  report.standInMaterials.sort();
  report.unmappedMaterials.sort();
  report.missingTextures = [...new Set(report.missingTextures)].sort();
  return { resources, materials: report };
}

/**
 * Registers a material's textures under the ids the HGRP material factory derives
 * (hgrpTextureAssetId of the preset's owner and the filename) and returns its texture table
 * without the files the manifest does not publish. Those are reported: a dropped slot turns
 * its subsystem off rather than sampling a silent white.
 */
async function loadMaterialTextures(
  library: VfxLibrary,
  owner: string,
  source: HGRPPresetMaterial,
  report: VfxMaterialReport,
): Promise<Record<string, string>> {
  const textures: Record<string, string> = {};
  await Promise.all(
    Object.entries(source.textures).map(async ([slot, file]) => {
      if (!library.manifest.files[`${VFX_ROOT}textures/${file}`]) {
        report.missingTextures.push(file);
        return;
      }
      await loadVfxTexture(library, hgrpTextureAssetId(owner, file), file);
      textures[slot] = file;
    }),
  );
  return textures;
}

/**
 * Stand-in for an effect shader without a particle path: one texture times a tint on
 * `particle_unlit`. Main texture = `_MainTex`, else the first `_SampleTex*`, white when there is
 * none; tint = `_TintColor` x `_TintColorIntensity`. particle_unlit writes premultiplied color,
 * so Unity's One / OneMinusSrcAlpha and SrcAlpha / OneMinusSrcAlpha both land on the
 * premultiplied blend, and a One destination on it with alpha 0 (additive). Other blend pairs
 * are reported unmapped.
 */
function vfxStandInMaterial(
  owner: string,
  source: HGRPPresetMaterial,
  textures: Record<string, string>,
): WebGPUMaterialDescriptor | { why: string } {
  const src = source.floats._SrcBlend;
  const dst = source.floats._DstBlend;
  let additive: number;
  if ((src === BLEND_ONE || src === BLEND_SRC_ALPHA) && dst === BLEND_ONE_MINUS_SRC_ALPHA) {
    additive = 0;
  } else if ((src === BLEND_ONE || src === BLEND_SRC_ALPHA) && dst === BLEND_ONE) {
    additive = 1;
  } else {
    return { why: `blend ${src}/${dst}` };
  }

  const sample = Object.keys(textures)
    .filter((slot) => /^_SampleTex\d+$/.test(slot))
    .sort()[0];
  const textureFile = textures._MainTex ?? (sample ? textures[sample] : undefined);
  const [r = 1, g = 1, b = 1, a = 1] = source.colors._TintColor ?? [];
  return {
    materialType: 'normal',
    customShaderId: 'particle_unlit_shader',
    albedo: { r, g, b, a },
    metallic: 0,
    roughness: 1,
    emissive: { r: 0, g: 0, b: 0, a: 1 },
    emissiveIntensity: 0,
    albedoTextureId: textureFile ? hgrpTextureAssetId(owner, textureFile) : undefined,
    alphaMode: 'blend',
    blendMode: 'premultiplied',
    doubleSided: source.floats._CullMode !== CULL_BACK,
    shaderParams: {
      intensity: source.floats._TintColorIntensity ?? 1,
      additive,
      frameBlending: 0,
    },
  };
}

// Textures and meshes are registered assets, global to the page: loaded once whichever effect
// asks first
const loadedTextures = new Map<string, Promise<void>>();
const loadedMeshes = new Map<string, Promise<GLTFModel>>();

function loadVfxTexture(library: VfxLibrary, assetId: string, file: string): Promise<void> {
  let loading = loadedTextures.get(assetId);
  if (!loading) {
    loading = AssetLoader.loadTextureFromURL(vfxUrl(library, `textures/${file}`), assetId);
    loading.catch(() => loadedTextures.delete(assetId));
    loadedTextures.set(assetId, loading);
  }
  return loading;
}

function vfxMeshAssetId(file: string): string {
  return `vfx_mesh:${file}`;
}

function loadVfxMesh(library: VfxLibrary, file: string): Promise<GLTFModel> {
  let loading = loadedMeshes.get(file);
  if (!loading) {
    const assetId = vfxMeshAssetId(file);
    loading = AssetLoader.loadGLTFModelFromURL(vfxUrl(library, file), assetId).then(() => {
      const model = assetRegistry.getAssetDescriptor<'gltf'>(assetId)?.rawData as
        | GLTFModel
        | undefined;
      if (!model) throw new Error(`${file}: no model registered`);
      return model;
    });
    loading.catch(() => loadedMeshes.delete(file));
    loadedMeshes.set(file, loading);
  }
  return loading;
}
