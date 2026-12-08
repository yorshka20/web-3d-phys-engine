import type { FactoryColor, FactoryLight } from '@ecs/components/factory/FactoryComponent';
import { STATUS_BLOCKED, STATUS_IDLE, STATUS_UNPOWERED, STATUS_WORKING } from '@factory/state';
import type { HGRPFactoryLights } from '../formats/factory';
import { srgbToLinear } from '../frames';

// The building state (FacBuildingState) each simulated status shows as
const STATE_OF_STATUS: readonly (readonly [number, string])[] = [
  [STATUS_IDLE, 'Idle'],
  [STATUS_WORKING, 'Normal'],
  [STATUS_BLOCKED, 'Blocked'],
  [STATUS_UNPOWERED, 'NotInPowerNet'],
];

function linear([r, g, b]: [number, number, number], intensity: number): FactoryColor {
  return [srgbToLinear(r) * intensity, srgbToLinear(g) * intensity, srgbToLinear(b) * intensity];
}

/** A unit's lights by simulated status (FactoryVisuals.lights). */
export function readFactoryLights(lights: HGRPFactoryLights): ReadonlyMap<number, FactoryLight> {
  const byStatus = new Map<number, FactoryLight>();
  for (const [status, state] of STATE_OF_STATUS) {
    const light = lights[state];
    if (!light) continue;
    const { flash } = light;
    byStatus.set(status, {
      color: linear(light.color, light.intensity),
      flash: flash && {
        color: linear(flash.color, flash.intensity),
        period: flash.duration / 1000,
      },
    });
  }
  return byStatus;
}
