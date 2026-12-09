import { createFootPlantState, type FootPlantState } from '@animation/ik/footPlant';
import { vec3 } from 'gl-matrix';
import { Component } from '../../core/ecs/Component';

/**
 * Plants a humanoid character's feet on the ground under them (FootIKSystem): the pelvis drops
 * to the lower foot's ground, each leg bends to its own, the soles turn to the slope. Its state
 * is the plant being followed — what the springs settle toward across frames.
 */
export class FootIKComponent extends Component {
  static componentName = 'FootIK';

  enabled = true;
  plant: FootPlantState = createFootPlantState();
  // Each sole's ground normal as followed, world space (left, right)
  readonly normals = [vec3.fromValues(0, 1, 0), vec3.fromValues(0, 1, 0)] as const;

  constructor() {
    super(FootIKComponent.componentName);
  }

  recreate(): void {
    this.reset();
  }

  reset(): void {
    super.reset();
    this.enabled = true;
    this.plant = createFootPlantState();
    for (const normal of this.normals) vec3.set(normal, 0, 1, 0);
  }
}
