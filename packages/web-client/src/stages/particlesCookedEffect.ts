import { Transform3DComponent } from '@ecs/components/physics/Transform3DComponent';
import { ParticleEffectComponent } from '@ecs/components/rendering/ParticleEffectComponent';
import { ParticleRenderComponent } from '@ecs/components/rendering/ParticleRenderComponent';
import { Entity } from '@ecs/core/ecs/Entity';
import { World } from '@ecs/core/ecs/World';
import type { VfxCurve, VfxEffect } from '@renderer/assets/vfx/types';
import type { FolderApi } from 'tweakpane';
import type { HGRPAssetManifest } from './hgrp/assetManifest';
import {
  createVfxLibrary,
  loadVfxEffect,
  type VfxLibrary,
  type VfxMaterialReport,
} from './hgrp/vfxLibrary';

// The particles page's "Cooked effect" section: one effect of the cooked library
// (`<hgrp root>/_vfx/`, loaded by hgrp/vfxLibrary.ts as the HGRP stage loads it), played by the
// real ParticleEffectComponent + ParticleSimulationSystem on a free clock, with what its
// materials could not take on listed.

export const DEFAULT_COOKED_EFFECT = 'P_laevat_relax_sp_01_ui';

export interface CookedEffectReport extends VfxMaterialReport {
  systems: number;
  drawn: number;
  inactive: number;
  noRenderer: number; // render mode 'none'
  unresolved: number; // material or particle mesh not mapped
}

// Module scope: the debug tab is rebuilt whenever it is shown, the state must survive it
const cooked = {
  library: undefined as VfxLibrary | undefined,
  error: '',
  effect: DEFAULT_COOKED_EFFECT,
  entity: undefined as Entity | undefined,
  report: undefined as CookedEffectReport | undefined,
  span: 10,
  loading: false,
};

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

async function fetchCookedLibrary(): Promise<VfxLibrary> {
  const manifestUrl = new URL(import.meta.env.VITE_HGRP_MANIFEST, window.location.href).href;
  const response = await fetch(manifestUrl);
  if (!response.ok) throw new Error(`asset manifest ${manifestUrl}: HTTP ${response.status}`);
  return createVfxLibrary((await response.json()) as HGRPAssetManifest, manifestUrl);
}

/** Loads `name` and plays it from time 0 on the section's entity, replacing what played. */
export async function playCookedEffect(world: World, name: string): Promise<void> {
  const { library, entity } = cooked;
  if (!library || !entity) return;
  cooked.loading = true;
  try {
    const { effect, resources, materials } = await loadVfxEffect(library, name);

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
    meshUndrawn: '',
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
    folder.addBinding(stats, 'meshUndrawn', {
      label: 'mesh renderers (not drawn)',
      readonly: true,
      multiline: true,
      rows: 3,
    }),
  ];

  onVisibleFrame(() => {
    const fx = effectComponent();
    const simulation = fx?.simulation;
    const report = cooked.report;
    if (simulation && report) {
      report.drawn = simulation.systems.filter((s) => s.batch || s.trailBatch).length;
      report.inactive = simulation.skipped.inactiveSystems;
      report.unresolved = simulation.skipped.unresolvedRenderers;
      stats.live = simulation.systems.reduce((n, s) => n + s.simulation.count, 0);
      stats.drawnLive = simulation.batches.reduce(
        (n, b) => n + (b.mode === 'trail' ? 0 : b.count),
        0,
      );
      stats.systems =
        `${report.drawn}/${report.systems} drawn · ${report.inactive} inactive · ` +
        `${report.noRenderer} no renderer · ${report.unresolved} unresolved`;
      const s = simulation.skipped;
      stats.skipped =
        `subEmitters ${s.subEmitters} · ` + `meshShapes w/o data ${s.meshShapesWithoutData}`;
      stats.standIn = report.standInMaterials.join('\n') || 'none';
      stats.unmapped = report.unmappedMaterials.join('\n') || 'none';
      stats.missing = report.missingTextures.join('\n') || 'none';
      stats.meshUndrawn = report.undrawnMeshRenderers.join('\n') || 'none';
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
