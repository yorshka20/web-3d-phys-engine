import { Component } from '../../core/ecs/Component';

/** What of the scene's weather a drift field shows. */
export type DriftFieldSource = 'snow';

export interface DriftFieldProps {
  source: DriftFieldSource;
  // World units per metre
  unit: number;
}

/**
 * Instances that drift through a box about the camera (InstanceBatch.drift: the shader moves
 * them), as many shown as the weather's intensity of `source` asks of the batch's records, and
 * carried by the scene's wind (DriftFieldSystem). Its batches are on the entity's
 * InstanceRenderComponent.
 */
export class DriftFieldComponent extends Component {
  static componentName = 'DriftField';

  source: DriftFieldSource = 'snow';
  unit = 1;

  constructor(props: DriftFieldProps) {
    super(DriftFieldComponent.componentName);
    this.source = props.source;
    this.unit = props.unit;
  }

  recreate(props: DriftFieldProps): void {
    this.reset();
    this.source = props.source;
    this.unit = props.unit;
  }

  reset(): void {
    super.reset();
    this.source = 'snow';
    this.unit = 1;
  }
}
