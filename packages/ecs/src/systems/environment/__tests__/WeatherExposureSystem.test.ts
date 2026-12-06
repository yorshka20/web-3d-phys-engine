import { hermiteCurve } from '@animation/curve';
import { beforeEach, describe, expect, it } from 'vitest';
import { smoothDamp, SmoothedFloat } from '../../../components/environment/smoothedFloat';
import { WeatherComponent } from '../../../components/environment/WeatherComponent';
import { WeatherExposureComponent } from '../../../components/environment/WeatherExposureComponent';
import type { WetnessSettings } from '../../../components/environment/wetness';
import { AnimEventsComponent } from '../../../components/rendering/AnimEventsComponent';
import { World } from '../../../core/ecs/World';
import { WeatherExposureSystem } from '../WeatherExposureSystem';

// Unity curve keys as (time, value, in slope, out slope)
function curve(keys: [number, number, number, number][]) {
  return hermiteCurve(
    keys.map(([time, value, inSlope, outSlope]) => ({ time, value, inSlope, outSlope })),
  );
}

// The export's WaterInteractSettings (_global/rain/waterInteract.json, 1.7.2)
const SETTINGS: WetnessSettings = {
  maxWetness: curve([
    [0.5, 0.7, 0.0044047018, 0.0044047018],
    [100, 0.85, 0.0001752008, 0.0001752008],
  ]),
  drenchSmoothTime: curve([
    [0, 20, -0.16, -0.16],
    [100, 4, -0.16, -0.16],
  ]),
  dryAfterSeconds: 4,
  drySmoothTime: 5,
};

// The export's snow curves (WaterInteractSettings snowIntensityTo*, meltSnow*)
const SNOW_SETTINGS: WetnessSettings = {
  maxWetness: curve([
    [0, 0, 0, 0],
    [12, 0, 0, 0.0025880772],
    [40, 0.6, 0.00781624, 0.0139831565],
    [100, 1, 0.0037014587, 0.0037014587],
  ]),
  drenchSmoothTime: curve([
    [0, 6, 0, -0.030157166],
    [100, 2.9842834, -0.030157166, -2],
  ]),
  dryAfterSeconds: 6,
  drySmoothTime: 10,
};

const FRAME = 1 / 60;

describe('smoothDamp', () => {
  it('approaches without overshoot and lands on the target', () => {
    let value = 0;
    let speed = 0;
    for (let i = 0; i < 600; i++) {
      [value, speed] = smoothDamp(value, 1, speed, 1, FRAME);
      expect(value).toBeLessThanOrEqual(1);
    }
    expect(value).toBeCloseTo(1, 3);
  });

  it('snaps a SmoothedFloat onto its target within 0.001', () => {
    const smoothed = new SmoothedFloat(0);
    smoothed.smoothTime = 0.1;
    smoothed.setTarget(1);
    for (let i = 0; i < 120; i++) smoothed.update(FRAME);
    expect(smoothed.value).toBe(1);
    expect(smoothed.update(FRAME)).toBe(false);
  });
});

describe('WeatherExposureSystem', () => {
  let world: World;
  let weather: WeatherComponent;
  let exposure: WeatherExposureComponent;
  let events: AnimEventsComponent;

  beforeEach(() => {
    (World as unknown as { instance: World | null }).instance = null;
    world = new World();
    world.addSystem(new WeatherExposureSystem());
    const environment = world.createEntity('object');
    weather = world.createComponent(WeatherComponent, {
      settings: SETTINGS,
      snowSettings: SNOW_SETTINGS,
    }) as WeatherComponent;
    environment.addComponent(weather);
    world.addEntity(environment);
    const character = world.createEntity('object');
    exposure = world.createComponent(WeatherExposureComponent, {}) as WeatherExposureComponent;
    character.addComponent(exposure);
    events = world.createComponent(AnimEventsComponent, {}) as AnimEventsComponent;
    character.addComponent(events);
    world.addEntity(character);
  });

  const run = async (seconds: number) => {
    for (let t = 0; t < seconds - 1e-9; t += FRAME) {
      await world.updateRender(FRAME);
      events.fired.length = 0;
    }
  };
  const fire = (intensity: number) =>
    events.fired.push({
      time: 0,
      functionName: 'SetWetIntensity',
      stringParameter: '',
      floatParameter: intensity,
      intParameter: 0,
    });

  it("soaks on tangtang's SetWetIntensity 90, then dries 4 s after the -1", async () => {
    fire(90);
    // Intensity 90: SmoothDamp over 5.6 s toward ~0.848, the curves' values there
    await run(5.6);
    expect(exposure.effect.wetGlobal).toBeGreaterThan(0.4);
    await run(60);
    expect(exposure.effect.wetGlobal).toBeCloseTo(0.848, 3);
    const soaked = exposure.effect.wetGlobal;

    fire(-1);
    await run(3.9);
    expect(exposure.effect.wetGlobal).toBe(soaked);
    await run(30);
    expect(exposure.effect.wetGlobal).toBe(0);
  });

  it('wets the rain channel while it rains and lets the preview override everything', async () => {
    weather.raining = true;
    weather.rainIntensity = 100;
    await run(30);
    expect(exposure.effect.rain).toBeCloseTo(0.85, 2);
    expect(exposure.effect.wetGlobal).toBe(0);

    weather.preview = { rain: 0, wet: 1, wetGlobal: 0.5, snow: 0, waterlineY: 1.2 };
    await world.updateRender(FRAME);
    expect(exposure.effect).toEqual({ rain: 0, wet: 1, wetGlobal: 0.5, snow: 0, waterlineY: 1.2 });
  });

  it('builds snow up while it snows and melts it 6 s after it stops', async () => {
    weather.snowing = true;
    weather.snowIntensity = 100;
    await run(20);
    expect(exposure.effect.snow).toBeCloseTo(1, 2);
    expect(exposure.effect.rain).toBe(0);

    weather.snowing = false;
    await run(5.9);
    expect(exposure.effect.snow).toBeCloseTo(1, 2);
    await run(40);
    expect(exposure.effect.snow).toBeLessThan(0.01);
  });
});
