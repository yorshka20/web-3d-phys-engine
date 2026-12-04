import { Component } from '../../core/ecs/Component';

export interface HGRPLightComponentProps {
  nprType: number;
  nprParams: readonly [number, number, number, number];
  falloffExponent: number;
  specularIntensity: number;
}

/**
 * What the HGRP character shading reads of a light beside its LightSource3DComponent: which of
 * the game's character-light formulas applies (`m_lightNPRType`), that formula's parameter row
 * (`m_lightNPRData`; a fog light's first parameter is its fog alpha), the distance falloff
 * curve (`m_falloffExponent`) and the specular scale. The meanings per type are in the
 * renderer's sceneLights.ts, which packs them.
 */
export class HGRPLightComponent extends Component {
  static componentName = 'HGRPLight';

  nprType = 0;
  nprParams: [number, number, number, number] = [0, 0, 0, 0];
  falloffExponent = -1;
  specularIntensity = 1;

  constructor(props: HGRPLightComponentProps) {
    super(HGRPLightComponent.componentName);
    this.apply(props);
  }

  recreate(props: HGRPLightComponentProps): void {
    this.reset();
    this.apply(props);
  }

  reset(): void {
    super.reset();
    this.nprType = 0;
    this.nprParams = [0, 0, 0, 0];
    this.falloffExponent = -1;
    this.specularIntensity = 1;
  }

  private apply(props: HGRPLightComponentProps): void {
    this.nprType = props.nprType;
    this.nprParams = [...props.nprParams];
    this.falloffExponent = props.falloffExponent;
    this.specularIntensity = props.specularIntensity;
  }
}
