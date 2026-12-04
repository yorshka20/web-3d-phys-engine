import type { RenderMaterialOverride } from '@renderer/frame/types';
import type { HGRPMaterialDescriptor } from '@renderer/material/hgrp/descriptor';
import { Component } from '../../core/ecs/Component';

export interface AfterImageGhostProps {
  // The entity whose afterimage this is
  host: string;
  // The capture's identity on its host (EntityRenderVfxSystem's bookkeeping)
  key: string;
  materialKey: string;
  material: HGRPMaterialDescriptor;
}

/**
 * An afterimage ghost (EntityVFXAfterImageController's capture): an entity drawing its host's
 * model frozen in the pose of the capture time, every draw in the effect's material instead of
 * its own, with `override` written over that material as the ghost ages. EntityRenderVfxSystem
 * makes, updates and removes ghost entities; WebGPURenderSystem swaps the material in.
 */
export class AfterImageGhostComponent extends Component {
  static componentName = 'AfterImageGhost';

  host = '';
  key = '';
  materialKey = '';
  material!: HGRPMaterialDescriptor;
  override: RenderMaterialOverride | undefined = undefined;

  constructor(props: AfterImageGhostProps) {
    super(AfterImageGhostComponent.componentName);
    this.assign(props);
  }

  private assign(props: AfterImageGhostProps): void {
    this.host = props.host;
    this.key = props.key;
    this.materialKey = props.materialKey;
    this.material = props.material;
    this.override = undefined;
  }

  recreate(props: AfterImageGhostProps): void {
    this.reset();
    this.assign(props);
  }

  reset(): void {
    super.reset();
    this.host = '';
    this.key = '';
    this.materialKey = '';
    this.override = undefined;
  }
}
