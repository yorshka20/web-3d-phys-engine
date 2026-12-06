import type { WebGPUMaterialDescriptor } from '@renderer/material/types';
import { Component } from '../../../core/ecs/Component';

export interface MaterialProps {
  material: WebGPUMaterialDescriptor;
}

/**
 * The material of a procedural mesh (a Mesh3DComponent shape that is not a glTF asset). A model
 * asset carries its materials per primitive and takes no MaterialComponent.
 */
export class MaterialComponent extends Component {
  static componentName = 'Material';

  material!: WebGPUMaterialDescriptor;

  constructor(props: MaterialProps) {
    super(MaterialComponent.componentName);
    this.material = props.material;
  }

  recreate(props: MaterialProps): void {
    this.reset();
    this.material = props.material;
  }
}
