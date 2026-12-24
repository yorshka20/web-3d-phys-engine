import type { FamilyLightData } from '@renderer/frame/types';
import { Component } from '../../core/ecs/Component';

export interface LightFamilyDataComponentProps {
  data: Partial<FamilyLightData>;
}

/**
 * What the material families' shading reads of a light beside its LightSource3DComponent
 * (FamilyLightData: one field per family, each family declaring its own). The engine never looks
 * inside it: the frame's light carries it as it is.
 */
export class LightFamilyDataComponent extends Component {
  static componentName = 'LightFamilyData';

  data: Partial<FamilyLightData> = {};

  constructor(props: LightFamilyDataComponentProps) {
    super(LightFamilyDataComponent.componentName);
    this.data = props.data;
  }

  recreate(props: LightFamilyDataComponentProps): void {
    this.reset();
    this.data = props.data;
  }

  reset(): void {
    super.reset();
    this.data = {};
  }
}
