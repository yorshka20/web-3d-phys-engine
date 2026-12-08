import type { CameraControlComponent } from '@ecs/components/rendering/camera/CameraControlComponent';
import {
  type CameraControlConfigUpdate,
  MAX_ORBIT_ELEVATION,
  type OrbitView,
} from '@ecs/components/rendering/camera/CameraControlTypes';
import type { FactoryView } from './session';

const QUARTER = Math.PI / 2;
const NORMAL_MIN_ELEVATION = (10 * Math.PI) / 180;

// The normal view is the orbit camera every stage has: the left button turns it, the right one
// pans (a click, unlike a drag, is the tool's). The build view looks straight down at a
// grid-aligned turn and does not turn, so both buttons pan. Both pan over the ground.
const VIEW_CONTROLS: Record<FactoryView, CameraControlConfigUpdate['orbit']> = {
  build: {
    enableRotation: false,
    panButton: 2,
    panPlane: 'ground',
    minElevation: QUARTER,
    maxElevation: QUARTER,
  },
  normal: {
    enableRotation: true,
    rotateButton: 0,
    panButton: 2,
    panPlane: 'ground',
    minElevation: NORMAL_MIN_ELEVATION,
    maxElevation: MAX_ORBIT_ELEVATION,
  },
};

/**
 * Moves an orbit camera between the factory's views. The normal view's angles are kept while
 * the build view is up, so returning finds the camera turned the way the player left it; the
 * target and distance carry over both ways.
 */
export class FactoryCameraViews {
  private normal?: Pick<OrbitView, 'azimuth' | 'elevation'>;

  constructor(private readonly control: CameraControlComponent) {}

  show(view: FactoryView): void {
    const goal = this.control.getOrbitGoal();
    if (!goal) return;
    this.control.updateConfig({ orbit: VIEW_CONTROLS[view] });
    if (view === 'build') {
      this.normal = { azimuth: goal.azimuth, elevation: goal.elevation };
      this.control.setOrbitGoal({
        azimuth: Math.round(goal.azimuth / QUARTER) * QUARTER,
        elevation: QUARTER,
      });
    } else if (this.normal) {
      this.control.setOrbitGoal(this.normal);
    }
  }
}
