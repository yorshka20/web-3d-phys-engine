import { Transform3DComponent } from '@ecs/components/physics/Transform3DComponent';
import { ParticleEffectComponent } from '@ecs/components/rendering/ParticleEffectComponent';
import { ParticleRenderComponent } from '@ecs/components/rendering/ParticleRenderComponent';
import { Entity } from '@ecs/core/ecs/Entity';
import { World } from '@ecs/core/ecs/World';
import type { ParticleEffectResources } from '@ecs/systems/rendering/particles/ParticleEffectSimulation';
import type { GLTFModel } from '@renderer/assets/GltfModel';
import type { VfxCurve, VfxEffect } from '@renderer/assets/vfx/types';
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
import type { FolderApi } from 'tweakpane';
import { type HGRPAssetManifest, hgrpAssetKind } from './hgrp/assetManifest';

// The particles page's "Cooked effect" section: one effect of the cooked library
// (`<hgrp root>/_vfx/`), played by the real ParticleEffectComponent + ParticleSimulationSystem
// on a free clock. A material whose shader has an HGRP particle path becomes the HGRP material
// the character stages build from the same preset format; any other effect shader goes through
// a stand-in adapter onto `particle_unlit` and is listed as such: what that adapter cannot
// express is reported, not guessed.

export const DEFAULT_COOKED_EFFECT = 'P_laevat_relax_sp_01_ui';

const VFX_ROOT = '_vfx/';
// Unity BlendMode enum values (UnityEngine.Rendering.BlendMode)
const BLEND_ONE = 1;
const BLEND_SRC_ALPHA = 5;
const BLEND_ONE_MINUS_SRC_ALPHA = 10;
// Unity CullMode.Back
const CULL_BACK = 2;

export interface CookedEffectReport {
  systems: number;
  drawn: number;
  inactive: number;
  noRenderer: number; // render mode 'none'
  unresolved: number; // material or particle mesh not mapped
  standInMaterials: string[]; // `<material>: <shader>`, drawn by the particle_unlit stand-in
  unmappedMaterials: string[]; // `<material>: <why>`
  missingTextures: string[]; // referenced by a material, not in the asset manifest
}

interface CookedLibrary {
  manifestUrl: string;
  manifest: HGRPAssetManifest;
  effects: string[];
}

// Module scope: the debug tab is rebuilt whenever it is shown, the state must survive it
const cooked = {
  library: undefined as CookedLibrary | undefined,
  error: '',
  effect: DEFAULT_COOKED_EFFECT,
  entity: undefined as Entity | undefined,
  report: undefined as CookedEffectReport | undefined,
  span: 10,
  loading: false,
};

const loadedTextures = new Map<string, Promise<void>>();
const loadedMeshes = new Map<string, Promise<GLTFModel>>();

/**
 * Places the effect entity and starts the default effect. Without an asset manifest (no
 * `assets/hgrp/` checkout) the section stays empty and says why in the tab.
 */
export async function createCookedEffect(world: World, position: [number, number, number]) {
  const entity = world.createEntity('object');
  entity.setLabel('particles_cooked_effect');
  entity.addComponent(world.createComponent(Transform3DComponent, { position }));
  world.addEntity(entity);
  cooked.entity = entity;
  try {
    cooked.library = await fetchCookedLibrary();
    if (!cooked.library.effects.includes(cooked.effect)) {
      cooked.effect = cooked.library.effects[0] ?? '';
    }
    if (cooked.effect) await playCookedEffect(world, cooked.effect);
  } catch (error) {
    cooked.error = String(error);
    console.warn('[particles] cooked effect library unavailable:', error);
  }
}

export function setCookedEffectVisible(visible: boolean): void {
  const entity = cooked.entity;
  if (!entity?.hasComponent(ParticleRenderComponent.componentName)) return;
  entity.getComponent<ParticleRenderComponent>(ParticleRenderComponent.componentName).visible =
    visible;
}

async function fetchCookedLibrary(): Promise<CookedLibrary> {
  const manifestUrl = new URL(import.meta.env.VITE_HGRP_MANIFEST, window.location.href).href;
  const response = await fetch(manifestUrl);
  if (!response.ok) throw new Error(`asset manifest ${manifestUrl}: HTTP ${response.status}`);
  const manifest = (await response.json()) as HGRPAssetManifest;
  const effects = Object.keys(manifest.files)
    .filter((path) => hgrpAssetKind(path) === 'vfxEffect')
    .map((path) => path.slice(VFX_ROOT.length, -'.vfx.json'.length))
    .sort();
  return { manifestUrl, manifest, effects };
}

function vfxUrl(library: CookedLibrary, path: string): string {
  const file = library.manifest.files[VFX_ROOT + path];
  if (!file) throw new Error(`${VFX_ROOT}${path} is not in the asset manifest`);
  return new URL(file, library.manifestUrl).href;
}

async function fetchJson<T>(url: string): Promise<T> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${url}: HTTP ${response.status}`);
  return (await response.json()) as T;
}

/** Loads `name` and plays it from time 0 on the section's entity, replacing what played. */
export async function playCookedEffect(world: World, name: string): Promise<void> {
  const { library, entity } = cooked;
  if (!library || !entity) return;
  cooked.loading = true;
  try {
    const effect = await fetchJson<VfxEffect>(vfxUrl(library, `${name}.vfx.json`));
    const preset = await fetchJson<HGRPPreset>(vfxUrl(library, effect.preset));
    const { resources, materials } = await resolveResources(library, effect, preset);

    if (entity.hasComponent(ParticleEffectComponent.componentName)) {
      // Same entity, so the batch keys (`<entity>:<system>`) and their GPU buffers are reused
      const fx = entity.getComponent<ParticleEffectComponent>(
        ParticleEffectComponent.componentName,
      );
      fx.effect = effect;
      fx.resources = resources;
      fx.elapsed = 0;
      fx.stopEmittingAt = undefined;
      fx.finished = false;
      fx.simulation = undefined;
    } else {
      entity.addComponent(
        world.createComponent(ParticleEffectComponent, {
          effect,
          resources,
          clock: { kind: 'free', paused: false },
        }),
      );
      entity.addComponent(
        world.createComponent<ParticleRenderComponent, typeof ParticleRenderComponent>(
          ParticleRenderComponent,
          {},
        ),
      );
    }
    cooked.effect = name;
    cooked.span = effectSpan(effect);
    cooked.report = {
      systems: effect.systems.length,
      drawn: 0,
      inactive: 0,
      noRenderer: effect.systems.filter((s) => s.renderer.mode === 'none').length,
      unresolved: 0,
      ...materials,
    };
  } finally {
    cooked.loading = false;
  }
}

interface MaterialReport {
  standInMaterials: string[];
  unmappedMaterials: string[];
  missingTextures: string[];
}

async function resolveResources(
  library: CookedLibrary,
  effect: VfxEffect,
  preset: HGRPPreset,
): Promise<{ resources: ParticleEffectResources; materials: MaterialReport }> {
  const used = new Set<string>();
  const meshes = new Set<string>();
  const shapeMeshes = new Set<string>();
  for (const system of effect.systems) {
    if (system.renderer.material) used.add(system.renderer.material);
    if (system.renderer.mode === 'mesh' && system.renderer.mesh) meshes.add(system.renderer.mesh);
    if (system.shape?.type === 'mesh' && system.shape.mesh) shapeMeshes.add(system.shape.mesh);
  }

  const resources: ParticleEffectResources = { materials: {}, meshes: {}, shapeMeshes: {} };
  const report: MaterialReport = {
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
  library: CookedLibrary,
  owner: string,
  source: HGRPPresetMaterial,
  report: MaterialReport,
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

function loadVfxTexture(library: CookedLibrary, assetId: string, file: string): Promise<void> {
  let loading = loadedTextures.get(assetId);
  if (!loading) {
    loading = AssetLoader.loadTextureFromURL(vfxUrl(library, `textures/${file}`), assetId);
    loadedTextures.set(assetId, loading);
  }
  return loading;
}

function vfxMeshAssetId(file: string): string {
  return `vfx_mesh:${file}`;
}

function loadVfxMesh(library: CookedLibrary, file: string): Promise<GLTFModel> {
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
    loadedMeshes.set(file, loading);
  }
  return loading;
}

function curveMax(curve: VfxCurve): number {
  switch (curve.kind) {
    case 'const':
      return curve.value;
    case 'randomConst':
      return Math.max(curve.min, curve.max);
    case 'curve':
      return Math.max(...curve.samples) * curve.scale;
    case 'randomCurve':
      return Math.max(...curve.min, ...curve.max) * curve.scale;
  }
}

// The effect time by which every system has finished its first cycle and its last particle has
// died: the scrubber's range (a looping system keeps going past it)
function effectSpan(effect: VfxEffect): number {
  let span = effect.logic?.duration ?? 0;
  for (const system of effect.systems) {
    const end = curveMax(system.startDelay) + system.duration + curveMax(system.startLifetime);
    span = Math.max(span, end);
  }
  return Math.ceil(Math.max(span, 1));
}

function effectComponent(): ParticleEffectComponent | undefined {
  const entity = cooked.entity;
  return entity?.hasComponent(ParticleEffectComponent.componentName)
    ? entity.getComponent<ParticleEffectComponent>(ParticleEffectComponent.componentName)
    : undefined;
}

/** The section's controls and read-outs, built into `folder` by the page's debug tab. */
export function mountCookedEffectFolder(
  world: World,
  folder: FolderApi,
  onVisibleFrame: (tick: () => void) => void,
): void {
  const library = cooked.library;
  if (!library) {
    folder.addBinding({ library: cooked.error }, 'library', {
      readonly: true,
      multiline: true,
      rows: 2,
    });
    return;
  }

  const picker = { effect: cooked.effect };
  const pickerBinding = folder
    .addBinding(picker, 'effect', {
      label: 'effect',
      options: Object.fromEntries(library.effects.map((name) => [name, name])),
    })
    .on('change', (ev) => {
      if (ev.value === cooked.effect || cooked.loading) return;
      void playCookedEffect(world, ev.value).catch((error) =>
        console.error(`[particles] ${ev.value}:`, error),
      );
    });

  const clock = {
    get time(): number {
      return effectComponent()?.elapsed ?? 0;
    },
    set time(value: number) {
      const fx = effectComponent();
      if (fx) fx.elapsed = value;
    },
    get paused(): boolean {
      const fx = effectComponent();
      return fx?.clock.kind === 'free' ? Boolean(fx.clock.paused) : false;
    },
    set paused(value: boolean) {
      const fx = effectComponent();
      if (fx?.clock.kind === 'free') fx.clock.paused = value;
    },
  };
  folder.addButton({ title: 'Restart' }).on('click', () => {
    clock.time = 0;
  });
  const paused = folder.addBinding(clock, 'paused', { label: 'pause' });
  // The scrubber's range follows the playing effect, so it is rebuilt when the effect changes
  let shownSpan = cooked.span;
  let scrubber = folder.addBinding(clock, 'time', { label: 'time', min: 0, max: shownSpan });

  const stats = {
    live: 0,
    drawnLive: 0,
    systems: '',
    skipped: '',
    standIn: '',
    unmapped: '',
    missing: '',
  };
  const readouts = [
    folder.addBinding(stats, 'live', { label: 'live (simulated)', readonly: true }),
    folder.addBinding(stats, 'drawnLive', { label: 'live (drawn)', readonly: true }),
    folder.addBinding(stats, 'systems', { label: 'systems', readonly: true }),
    folder.addBinding(stats, 'skipped', { label: 'sim skipped', readonly: true, rows: 2 }),
    folder.addBinding(stats, 'standIn', {
      label: 'stand-in (no particle shader)',
      readonly: true,
      multiline: true,
      rows: 3,
    }),
    folder.addBinding(stats, 'unmapped', {
      label: 'unmapped materials',
      readonly: true,
      multiline: true,
      rows: 3,
    }),
    folder.addBinding(stats, 'missing', {
      label: 'missing textures',
      readonly: true,
      multiline: true,
      rows: 2,
    }),
  ];

  onVisibleFrame(() => {
    const fx = effectComponent();
    const simulation = fx?.simulation;
    const report = cooked.report;
    if (simulation && report) {
      report.drawn = simulation.batches.length;
      report.inactive = simulation.skipped.inactiveSystems;
      report.unresolved = simulation.skipped.unresolvedRenderers;
      stats.live = simulation.systems.reduce((n, s) => n + s.simulation.count, 0);
      stats.drawnLive = simulation.batches.reduce((n, b) => n + b.count, 0);
      stats.systems =
        `${report.drawn}/${report.systems} drawn · ${report.inactive} inactive · ` +
        `${report.noRenderer} no renderer · ${report.unresolved} unresolved`;
      const s = simulation.skipped;
      stats.skipped =
        `subEmitters ${s.subEmitters} · trails ${s.trails} · ` +
        `meshShapes w/o data ${s.meshShapesWithoutData}`;
      stats.standIn = report.standInMaterials.join('\n') || 'none';
      stats.unmapped = report.unmappedMaterials.join('\n') || 'none';
      stats.missing = report.missingTextures.join('\n') || 'none';
    }
    if (cooked.span !== shownSpan) {
      shownSpan = cooked.span;
      const index = folder.children.indexOf(scrubber);
      scrubber.dispose();
      scrubber = folder.addBinding(clock, 'time', { label: 'time', min: 0, max: shownSpan, index });
    }
    // An effect that failed to load puts the picker back on the one still playing
    if (!cooked.loading && picker.effect !== cooked.effect) {
      picker.effect = cooked.effect;
      pickerBinding.refresh();
    }
    scrubber.refresh();
    paused.refresh();
    for (const readout of readouts) readout.refresh();
  });
}
