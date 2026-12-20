import type { World } from '@ecs/core/ecs/World';
import type { RenderCapture } from '@ecs/systems/rendering/WebGPURenderSystem';
import { afterPresentedFrames } from '@renderer/frame/presented';
import { taaSettleFrames } from '@renderer/webGPU/renderer/passes/TAAPass';
import { sceneSettings } from '@renderer/webGPU/renderer/sceneSettings';
import { applyCapture, captureStill } from '../capture/session';
import { CAMERA_VIEW_PRESETS, cameraViews } from '../ui/camera/views';
import { setUIHidden } from '../ui/visibility';
import { applyFloorSettings, floorSettings } from './backdrop';
import { BODY_PARTS, bodyPartSphere, type PartSubject } from './bodyPart';
import { oneOf, type StageCameraPose, type StageRequest } from './request';

// A character stage as an automated client sees it: a request (request.ts) applied in full, then
// a ready signal once the picture it asked for is on screen and stable, so a picture taken on the
// signal is reproducible. Two channels carry the signal:
//
//   <html data-stage-ready="0|1|error">  (data-stage-error holds the message on "error")
//   window.stage.ready                   the page URL's request, applied
//   window.stage.apply(request)          a later request, resolved once it is on screen
//   window.stage.parse(query)            the request a query string makes
//   window.stage.catalog()               what a request can name
//   window.stage.camera()                the orbit pose on screen, as a request's `camera`
//   window.stage.capture(capture)        the picture drawn against a background (the scene,
//                                        transparent or a key colour) as a PNG; the background
//                                        stays set, capture(null) returns to the scene
//
// Requests run one at a time, in call order. scripts/shot.mjs is the client.

const DEGREES = Math.PI / 180;

// Frames that may still have been in flight when the request finished: a render() started
// before the last change can complete after it, and the orbit camera lands its pose on the next
// logic tick.
const IN_FLIGHT_FRAMES = 4;

const ANGLED_VIEWS = CAMERA_VIEW_PRESETS.map((preset) => preset.id);

export interface StageCatalog {
  characters: { name: string; onStage: boolean; wardrobe: string[]; clips: string[] }[];
  views: string[];
  parts: string[];
}

export interface StageAutomation<R extends StageRequest = StageRequest> {
  ready: Promise<void>;
  apply(request: R): Promise<void>;
  parse(search: string): R;
  catalog(): StageCatalog;
  camera(): StageCameraPose | undefined;
  capture(capture: RenderCapture | null): Promise<Blob | undefined>;
}

declare global {
  interface Window {
    stage?: StageAutomation;
  }
}

export interface StageDriver<R extends StageRequest> {
  parse(search: string): R;
  // Resolves once the stage holds the request; the frames that show it are waited for here
  apply(request: R): Promise<void>;
  characters(): StageCatalog['characters'];
  // Further names the signal goes by: data-<alias>-ready
  alias?: string;
}

/**
 * Applies the page URL's request once the renderer presents its first frame (the device and
 * the managers a character load needs exist from then on), and exposes the automation API.
 */
export function installStageAutomation<R extends StageRequest>(
  world: World,
  driver: StageDriver<R>,
): StageAutomation<R> {
  let queue: Promise<void> = Promise.resolve();
  const signals = ['stage', ...(driver.alias ? [driver.alias] : [])];

  const mark = (state: '0' | '1' | 'error', error?: unknown) => {
    const { dataset } = document.documentElement;
    for (const signal of signals) {
      dataset[`${signal}Ready`] = state;
      if (state === 'error') {
        dataset[`${signal}Error`] = error instanceof Error ? error.message : String(error);
      } else {
        delete dataset[`${signal}Error`];
      }
    }
  };

  const enqueue = (request: () => R) => {
    const run = queue.then(async () => {
      mark('0');
      try {
        await driver.apply(request());
        await afterPresentedFrames(IN_FLIGHT_FRAMES + taaSettleFrames());
        mark('1');
      } catch (error) {
        mark('error', error);
        console.error(error);
        throw error;
      }
    });
    queue = run.catch(() => undefined);
    return run;
  };

  mark('0');
  const ready = afterPresentedFrames(1).then(() =>
    enqueue(() => driver.parse(window.location.search)),
  );
  // The rejection is reported through the ready signal; a client that never awaits `ready`
  // must not see an unhandled rejection
  ready.catch(() => undefined);

  const automation: StageAutomation<R> = {
    ready,
    apply: (request) => enqueue(() => request),
    parse: driver.parse,
    catalog: () => ({
      characters: driver.characters(),
      views: [...ANGLED_VIEWS, 'face', 'home'],
      parts: [...BODY_PARTS],
    }),
    camera: () => {
      const pose = cameraViews().current();
      return (
        pose && {
          azimuth: pose.azimuth / DEGREES,
          elevation: pose.elevation / DEGREES,
          distance: pose.distance,
          target: [...pose.target] as [number, number, number],
        }
      );
    },
    capture: async (capture) => {
      if (!capture) {
        await applyCapture(world, null);
        return undefined;
      }
      const frame = await captureStill(world, capture);
      const { encodePNG } = await import('@renderer/capture/png');
      const png = await encodePNG(frame, capture.background.kind === 'transparent');
      return new Blob([png as Uint8Array<ArrayBuffer>], { type: 'image/png' });
    },
  };
  window.stage = automation;
  return automation;
}

/** The request's fields that concern no character: the clock, the overlays, the floor's drop. */
export function applyStageSurroundings({ clock, ui, lift }: StageRequest): void {
  if (clock !== undefined) sceneSettings.shaderClock = clock === 'live' ? undefined : clock;
  if (ui !== undefined) setUIHidden(!ui);
  if (lift !== undefined) {
    if (lift !== 0 && floorSettings.mode === 'hidden') {
      throw new Error('lift lowers the floor, and no floor is drawn here');
    }
    floorSettings.drop = lift;
    applyFloorSettings();
  }
}

/**
 * Lands the camera where the request wants it, after everything that moves the characters. A
 * new cast without a view of its own is framed from the home angles.
 */
export async function applyStageView(
  { camera, part, view, characters }: StageRequest,
  subject: () => PartSubject | undefined,
): Promise<void> {
  const views = cameraViews();
  if (camera) {
    const { azimuth, elevation, distance, target } = camera;
    views.setPose(
      { azimuth: azimuth * DEGREES, elevation: elevation * DEGREES, distance, target },
      { animate: false },
    );
  } else if (part !== undefined) {
    const known = oneOf('part', part, BODY_PARTS);
    const angle = oneOf('view of a part', view ?? 'front', ANGLED_VIEWS);
    // The joints are where the last drawn frame had them, which may be before this request's pose
    await afterPresentedFrames(IN_FLIGHT_FRAMES);
    const character = subject();
    if (!character) throw new Error(`no character on stage to frame "${part}" of`);
    views.frameFrom(bodyPartSphere(character, known), angle);
  } else if (view === 'face') {
    views.face({ animate: false });
  } else if (view === 'home') {
    views.focus({ resetAngles: true, animate: false });
  } else if (view !== undefined) {
    views.preset(oneOf('view', view, [...ANGLED_VIEWS, 'face', 'home']), { animate: false });
  } else if (characters !== undefined) {
    views.focus({ resetAngles: true, animate: false });
  }
}
