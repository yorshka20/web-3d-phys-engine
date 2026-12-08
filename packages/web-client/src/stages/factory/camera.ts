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
// grid-aligned turn through an orthographic projection, so what stands on a cell is drawn over
// that cell wherever it is on screen, and leaves the mouse to the tools: it moves with the keys
// and the wheel only. Both pan over the ground.
const VIEW_CONTROLS: Record<FactoryView, CameraControlConfigUpdate['orbit']> = {
  build: {
    enableRotation: false,
    panButtons: [],
    panPlane: 'ground',
    minElevation: QUARTER,
    maxElevation: QUARTER,
    projection: 'orthographic',
  },
  normal: {
    enableRotation: true,
    rotateButton: 0,
    panButtons: [2],
    panPlane: 'ground',
    minElevation: NORMAL_MIN_ELEVATION,
    maxElevation: MAX_ORBIT_ELEVATION,
    projection: 'perspective',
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

  /** Back to the stage's opening pose, keeping the view: the build view stays straight down. */
  reset(view: FactoryView): void {
    const home = this.control.getOrbitHome();
    if (!home) return;
    this.normal = { azimuth: home.azimuth, elevation: home.elevation };
    this.control.setOrbitGoal(
      view === 'build'
        ? { ...home, azimuth: Math.round(home.azimuth / QUARTER) * QUARTER, elevation: QUARTER }
        : home,
    );
  }
}
