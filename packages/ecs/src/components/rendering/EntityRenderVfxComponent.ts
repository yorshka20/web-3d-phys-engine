import type { EntityVfx } from '@renderer/assets/vfx/entityTypes';
import type { RenderMaterialOverride, RenderOverlay } from '@renderer/frame/types';
import type { HGRPMaterialDescriptor } from '@renderer/material/hgrp/descriptor';
import { Component } from '../../core/ecs/Component';
import type { EntityVfxEvent } from '../../systems/rendering/entityVfx/playback';
import type { ParticleEffectClock } from './ParticleEffectComponent';

/** A cooked entity render VFX with what it draws with, ready to play. */
export interface EntityRenderVfxAsset {
  effect: EntityVfx;
  // An additive effect's material; without one the effect draws nothing
  overlay?: { materialKey: string; material: HGRPMaterialDescriptor };
  // A dissolve effect's _DissolveTex
  dissolveTexture?: string;
}

/** One effect's contribution this frame, to every draw its renderer mask selects. */
export interface EntityRenderVfxContribution {
  name: string;
  rendererMask: number;
  override?: RenderMaterialOverride;
  overlay?: RenderOverlay;
}

export interface EntityRenderVfxProps {
  clock?: ParticleEffectClock;
}

/**
 * The entity render VFX an entity can play on its own renderers (EntityRenderHelper.Play /
 * Stop). Play and stop calls are kept as a log in clock time and EntityRenderVfxSystem folds
 * them into this frame's state, so the state at any time is a function of the calls up to
 * it; writing a call drops the logged calls later than it (a future the clock ran back from).
 * WebGPURenderSystem puts `contributions` on the entity's draws.
 */
export class EntityRenderVfxComponent extends Component {
  static componentName = 'EntityRenderVfx';

  clock: ParticleEffectClock = { kind: 'free' };
  // Free clock: seconds elapsed
  elapsed = 0;
  // The clock's time this frame, set by EntityRenderVfxSystem
  time = 0;
  readonly effects = new Map<string, EntityRenderVfxAsset>();
  events: EntityVfxEvent[] = [];
  // EntityVFXPriorityType below which an effect is hidden; 0 shows every effect
  priorityFilter = 0;
  // EntityVFXRendererType of each glTF mesh instance, by instance index; unlisted: Normal
  rendererTypes: number[] = [];
  // Written by EntityRenderVfxSystem
  contributions: EntityRenderVfxContribution[] = [];

  constructor(props: EntityRenderVfxProps = {}) {
    super(EntityRenderVfxComponent.componentName);
    if (props.clock) this.clock = props.clock;
  }

  register(asset: EntityRenderVfxAsset): void {
    this.effects.set(asset.effect.name, asset);
  }

  play(name: string, at = this.time): void {
    this.log({ kind: 'play', name, at, force: false });
  }

  stop(name: string, at = this.time, force = false): void {
    this.log({ kind: 'stop', name, at, force });
  }

  clear(): void {
    this.events = [];
  }

  private log(event: EntityVfxEvent): void {
    this.events = this.events.filter((e) => e.at <= event.at);
    this.events.push(event);
  }

  recreate(props: EntityRenderVfxProps = {}): void {
    this.reset();
    if (props.clock) this.clock = props.clock;
  }

  reset(): void {
    super.reset();
    this.clock = { kind: 'free' };
    this.elapsed = 0;
    this.time = 0;
    this.effects.clear();
    this.events = [];
    this.priorityFilter = 0;
    this.rendererTypes = [];
    this.contributions = [];
  }
}
