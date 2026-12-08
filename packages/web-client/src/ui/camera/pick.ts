import { Camera3DComponent } from '@ecs/components/rendering/camera/Camera3DComponent';
import { CameraControlComponent } from '@ecs/components/rendering/camera/CameraControlComponent';
import { Entity } from '@ecs/core/ecs/Entity';
import { orbitBasis } from '@ecs/systems/rendering/OrbitCameraControlSystem';
import { isSceneSurfaceEvent } from '@ecs/utils/sceneSurface';
import type { WorldSphere } from './views';

export interface Pickable<T> {
  item: T;
  sphere: WorldSphere;
}

/**
 * Double-click on the scene picks the nearest sphere under the cursor, while the camera orbits. Spheres, not meshes:
 * the camera's own targets are the characters' bounding spheres, and a ray-sphere test needs
 * no depth readback or picking pass.
 */
export function onSceneDoubleClick<T>(
  camera: Entity,
  candidates: () => Pickable<T>[],
  onPick: (item: T) => void,
): () => void {
  const handler = (event: MouseEvent) => {
    if (!isSceneSurfaceEvent(event)) return;
    const ray = orbitPickRay(camera, event);
    if (!ray) return;
    const { origin, direction } = ray;

    let best: { item: T; distance: number } | undefined;
    for (const candidate of candidates()) {
      const hit = raySphere(origin, direction, candidate.sphere);
      if (hit !== undefined && (!best || hit < best.distance)) {
        best = { item: candidate.item, distance: hit };
      }
    }
    if (best) onPick(best.item);
  };
  document.addEventListener('dblclick', handler);
  return () => document.removeEventListener('dblclick', handler);
}

// The orbit camera as the frame sees it: its eye, its axes and the half extents of its view,
// at unit depth for a perspective lens and in world units for an orthographic one
function orbitLens(camera: Entity) {
  const control = camera.getComponent<CameraControlComponent>(CameraControlComponent.componentName);
  const lens = camera.getComponent<Camera3DComponent>(Camera3DComponent.componentName);
  if (control?.getMode() !== 'orbit') return undefined;
  const state = control.getOrbitState();
  const config = control.getOrbitConfig();
  if (!state || !config || !lens) return undefined;
  const { target } = config;
  const cosE = Math.cos(state.elevation);
  const eye = [
    target[0] + state.distance * cosE * Math.sin(state.azimuth),
    target[1] + state.distance * Math.sin(state.elevation),
    target[2] + state.distance * cosE * Math.cos(state.azimuth),
  ];
  const orthographic = config.projection === 'orthographic';
  const halfHeight =
    Math.tan(((lens.fov / 2) * Math.PI) / 180) * (orthographic ? state.distance : 1);
  return {
    eye,
    ...orbitBasis(state.azimuth, state.elevation),
    orthographic,
    halfHeight,
    halfWidth: halfHeight * lens.getAspectRatio(),
  };
}

/**
 * The ray from the orbit camera through the pointer, in world space: from the eye, or under an
 * orthographic projection, from the pointer's place on the eye's plane. Undefined under another
 * camera mode (a follow camera on a controlled character), which has no eye to cast from.
 */
export function orbitPickRay(
  camera: Entity,
  event: MouseEvent,
): { origin: number[]; direction: ArrayLike<number> } | undefined {
  const view = orbitLens(camera);
  if (!view) return undefined;
  const rect = (event.target as HTMLElement).getBoundingClientRect();
  const ndcX = ((event.clientX - rect.left) / rect.width) * 2 - 1;
  const ndcY = 1 - ((event.clientY - rect.top) / rect.height) * 2;
  const { eye, forward, right, up, halfWidth, halfHeight } = view;
  const across = [0, 1, 2].map((i) => right[i] * ndcX * halfWidth + up[i] * ndcY * halfHeight);
  if (view.orthographic) {
    return { origin: eye.map((e, i) => e + across[i]), direction: forward };
  }
  const direction = across.map((a, i) => a + forward[i]);
  const length = Math.hypot(direction[0], direction[1], direction[2]);
  return { origin: eye, direction: direction.map((d) => d / length) };
}

/**
 * Where the ray through the pointer meets the horizontal plane at `height`, as [x, z];
 * undefined when the ray runs level or away from it.
 */
export function orbitPickPlane(
  camera: Entity,
  event: MouseEvent,
  height = 0,
): [number, number] | undefined {
  const ray = orbitPickRay(camera, event);
  if (!ray) return undefined;
  const t = (height - ray.origin[1]) / ray.direction[1];
  if (!(t > 0)) return undefined;
  return [ray.origin[0] + ray.direction[0] * t, ray.origin[2] + ray.direction[2] * t];
}

/**
 * Where a world point appears in client pixels on `surface` (the canvas's client rect), seen by
 * the orbit camera: what `orbitPickRay` inverts. Undefined behind the eye or under another
 * camera mode.
 */
export function orbitProject(
  camera: Entity,
  point: ArrayLike<number>,
  surface: DOMRect,
): { x: number; y: number } | undefined {
  const view = orbitLens(camera);
  if (!view) return undefined;
  const { eye, forward, right, up, halfWidth, halfHeight } = view;
  const v = [point[0] - eye[0], point[1] - eye[1], point[2] - eye[2]];
  const dot = (a: ArrayLike<number>) => v[0] * a[0] + v[1] * a[1] + v[2] * a[2];
  const depth = dot(forward);
  if (depth <= 0) return undefined;
  const scale = view.orthographic ? 1 : depth;
  const ndcX = dot(right) / (scale * halfWidth);
  const ndcY = dot(up) / (scale * halfHeight);
  return {
    x: surface.left + ((ndcX + 1) / 2) * surface.width,
    y: surface.top + ((1 - ndcY) / 2) * surface.height,
  };
}

// Distance along the ray to the first intersection, or undefined
function raySphere(
  origin: ArrayLike<number>,
  direction: ArrayLike<number>,
  sphere: WorldSphere,
): number | undefined {
  const ox = origin[0] - sphere.center[0];
  const oy = origin[1] - sphere.center[1];
  const oz = origin[2] - sphere.center[2];
  const b = ox * direction[0] + oy * direction[1] + oz * direction[2];
  const c = ox * ox + oy * oy + oz * oz - sphere.radius * sphere.radius;
  const discriminant = b * b - c;
  if (discriminant < 0) return undefined;
  const t = -b - Math.sqrt(discriminant);
  return t >= 0 ? t : c < 0 ? 0 : undefined;
}
