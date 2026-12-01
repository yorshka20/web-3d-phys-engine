import {
  ActiveCameraTag,
  Camera3DComponent,
  CameraControlComponent,
  Input3DComponent,
  Input3DSystem,
  Mesh3DComponent,
  OrbitCameraControlSystem,
  PhysicsComponent,
  PhysicsSystem,
  FacialSystem,
  SkeletalAnimationSystem,
  SkeletonPoseSystem,
  StatsComponent,
  Transform3DComponent,
  Transform3DSystem,
  WebGPU3DRenderComponent,
  WebGPURenderSystem,
  World,
} from '@ecs';
import { rgba } from '@ecs/utils/color';
import { Vertex3D } from '@renderer/geometry/types';
import { AssetLoader } from '@renderer/webGPU/core/AssetLoader';
import { Game } from './game/Game';
import { createGeometryStage } from './stages/geometry';
import { createGLTFStage } from './stages/gltf';
import { createHGRPStage } from './stages/hgrp';
import { installCameraViews } from './ui/camera/views';
import { mountCameraPanel } from './ui/cameraPanel';
import { registerDebugTab } from './ui/debugPanel';
import { mountShortcutHint } from './ui/shortcuts';
import { createEntityTab } from './ui/entityTab';
import { createSpawnTab } from './ui/spawnTab';
// import { createEndfieldStage } from './stages/endfield';
// import { createPMXAnimationExample } from './stages/pmxAnimationExample';
// import { createPMXModelStage } from './stages/pmxModel';
// import { createZZZPMXModelStage } from './stages/zzz';

// Start the application when the page loads
window.addEventListener('load', () => {
  // new PhysicsEngineApp();
  main();
});

type Stage =
  | 'geometry'
  | 'pmxModel'
  | 'zzz'
  | 'endfield'
  | 'pmxAnimationExample'
  | 'gltfModel'
  | 'hgrp';

const stages: Stage[] = [
  'geometry',
  'pmxModel',
  'zzz',
  'endfield',
  'pmxAnimationExample',
  'gltfModel',
  'hgrp',
];

function resolveStage(): Stage {
  const requested = new URLSearchParams(window.location.search).get('stage');
  if (requested) {
    if (stages.includes(requested as Stage)) {
      return requested as Stage;
    }
    console.warn(`[main] unknown stage "${requested}", available: ${stages.join(', ')}`);
  }
  return stages[0];
}

const stage: Stage = resolveStage();

// A stage that mounts its own UI covers what the generic debug chrome (entity/spawn tabs,
// camera pane, key list) would show, and the two would overlap on screen
interface StageSetup {
  ownsUI?: boolean;
}

// The gltf test scene is laid out around the origin; the default framing looks at [0, 10, 8].
// Distances are paired with the lens: halving the field of view doubles the distance that
// frames the same subject (d = d0 * tan(fov0/2) / tan(fov/2)), so these were rescaled with the
// default lens going from 90 to 50 degrees. The character stage takes a longer lens still —
// a showcase screen frames a face without the edge stretch a wide angle gives it.
const stageCameraConfig: Partial<Record<Stage, CameraConfig>> = {
  gltfModel: { target: [0, 0.5, 0], distance: 34, elevationDegrees: 18 },
  endfield: { target: [0, 10, 0], distance: 60, elevationDegrees: 8 },
  hgrp: { target: [0, -0.2, 0], distance: 9, elevationDegrees: 8, fov: 30 },
};

async function main() {
  document.getElementById('boot-splash')?.remove();
  const rootElement = document.body;

  const game = new Game();
  const world = game.getWorld();

  world.addSystem(new Input3DSystem(rootElement));
  world.addSystem(new Transform3DSystem());
  world.addSystem(new PhysicsSystem());
  world.addSystem(new OrbitCameraControlSystem());
  world.addSystem(new SkeletalAnimationSystem());
  world.addSystem(new FacialSystem());
  world.addSystem(new SkeletonPoseSystem());
  world.addSystem(new WebGPURenderSystem(rootElement));

  const camera = create3DCamera(world, stageCameraConfig[stage]);
  // Presets, focus and reset through the orbit system's view API, plus their keys; installed
  // before the stage so a stage can hand it what to focus on
  installCameraViews(world, camera);
  createPlane(world);
  createCoordinate(world);

  let setup: StageSetup | undefined;
  switch (stage) {
    case 'geometry':
      await createGeometryStage(world);
      break;
    // case 'pmxModel':
    //   await createPMXModelStage(world);
    //   break;
    // case 'zzz':
    //   await createZZZPMXModelStage(world);
    //   break;
    // case 'pmxAnimationExample':
    //   await createPMXAnimationExample(world);
    //   break;
    // await createEndfieldStage(world);
    case 'gltfModel':
      await createGLTFStage(world);
      break;
    case 'endfield':
    case 'hgrp':
      setup = await createHGRPStage(world);
      break;
    default:
      break;
  }

  const debugChrome = !setup?.ownsUI;
  if (debugChrome) {
    // Registered after the stage so its own tabs keep the rail's first slot; the entity list
    // reads the world at mount time, so registration order does not affect what it shows.
    registerDebugTab(createEntityTab(world));
    registerDebugTab(createSpawnTab(world));
  }

  // Initialize the game
  await game.initialize();

  if (debugChrome) {
    // Camera parameters, editable (top-left); the key list in the corner
    mountCameraPanel(camera);
    mountShortcutHint();
  }

  game.start();

  // @ts-expect-error - Adding game to window for debugging purposes
  window.game = game;
  // @ts-expect-error - Adding game to window for debugging purposes
  window.assetLoader = AssetLoader;
}

const defaultMaterial = {
  albedo: rgba('#000000'),
  metallic: 0,
  roughness: 0.5,
  emissive: rgba('#000000'),
  emissiveIntensity: 0,
  materialType: 'normal' as const,
};

// Camera configuration interface for easy parameter adjustment
interface CameraConfig {
  // Position and orientation
  target?: [number, number, number];
  distance?: number;
  azimuthDegrees?: number; // Horizontal angle (0 = front, 90 = right, 180 = back, 270 = left)
  elevationDegrees?: number; // Vertical angle (0 = horizontal, 90 = straight up, -90 = straight down)

  // Camera properties
  fov?: number;
  aspectRatio?: number;
  near?: number;
  far?: number;

  // Control sensitivity
  zoomSensitivity?: number;
  panSensitivity?: number;
  rotationSensitivity?: number;
  moveSpeed?: number;

  // Control options
  enablePan?: boolean;
  enableZoom?: boolean;
  enableRotation?: boolean;

  // Distance limits
  minDistance?: number;
  maxDistance?: number;
}

function create3DCamera(world: World, config: CameraConfig = {}) {
  // Default configuration with easy-to-adjust parameters
  const {
    // Position and orientation
    target = [0, 10, 8],
    distance = 26,
    azimuthDegrees = 0,
    elevationDegrees = 10,

    // Camera properties
    fov = 50,
    aspectRatio = 16 / 9,
    near = 0.1,
    far = 1000,

    // Control sensitivity (optimized for better UX)
    zoomSensitivity = 0.002, // Faster zoom
    panSensitivity = 0.01, // Faster panning
    rotationSensitivity = 0.008, // Slightly faster rotation
    moveSpeed = 15.0, // Faster WASD movement

    // Control options
    enablePan = true,
    enableZoom = true,
    enableRotation = true,

    // Distance limits
    minDistance = 1,
    maxDistance = 100,
  } = config;

  // Convert degrees to radians
  const azimuth = (azimuthDegrees * Math.PI) / 180;
  const elevation = (elevationDegrees * Math.PI) / 180;

  // Calculate initial position using spherical coordinates
  const position: [number, number, number] = [
    target[0] + distance * Math.cos(elevation) * Math.sin(azimuth),
    target[1] + distance * Math.sin(elevation),
    target[2] + distance * Math.cos(elevation) * Math.cos(azimuth),
  ];

  // Create camera entity
  const camera = world.createEntity('camera');
  camera.setLabel('camera');

  // Add camera component
  camera.addComponent(
    world.createComponent(Camera3DComponent, {
      fov,
      aspectRatio,
      near,
      far,
      projectionMode: 'perspective',
      cameraMode: 'custom',
      controlMode: 'orbit',
      target,
    }),
  );

  // Add transform component
  camera.addComponent(
    world.createComponent(Transform3DComponent, {
      position,
      rotation: [0, 0, 0],
    }),
  );

  // Add control component with configured parameters
  const controlComponent = world.createComponent(CameraControlComponent, {
    mode: 'orbit',
    config: {
      orbit: {
        target,
        distance,
        minDistance,
        maxDistance,
        panSensitivity,
        zoomSensitivity,
        rotationSensitivity,
        moveSpeed,
        enablePan,
        enableZoom,
        enableRotation,
      },
    },
  });

  // Set initial orbit state with custom angles before adding to camera, and remember it as
  // the view a reset returns to
  (controlComponent as CameraControlComponent).updateOrbitState({ azimuth, elevation, distance });
  (controlComponent as CameraControlComponent).setOrbitHome();

  camera.addComponent(controlComponent);

  // Add input component
  camera.addComponent(world.createComponent(Input3DComponent, {}));

  // Mark as active camera
  camera.addComponent(world.createComponent(ActiveCameraTag, {}));

  // Add additional components for physics and stats
  camera.addComponent(world.createComponent(PhysicsComponent, { velocity: [0, 0, 0] }));
  camera.addComponent(world.createComponent(StatsComponent, { moveSpeedMultiplier: 5 }));

  // Add camera to world
  world.addEntity(camera);

  return camera;
}

function createPlane(world: World) {
  const plane = world.createEntity('object');
  plane.setLabel('plane');
  plane.addComponent(
    world.createComponent(Mesh3DComponent, {
      descriptor: {
        type: 'plane',
        params: { sx: 400, sy: 400, nx: 1, ny: 1, direction: 'y' },
      },
    }),
  );
  plane.addComponent(world.createComponent(Transform3DComponent, { position: [0, -1, 0] }));
  plane.addComponent(
    world.createComponent(WebGPU3DRenderComponent, {
      material: {
        albedo: rgba('#000000'),
        metallic: 0,
        roughness: 0.5,
        emissive: rgba('#000000'),
        emissiveIntensity: 0,
        customShaderId: 'checkerboard_shader',
        shaderParams: { cellSize: 4 },
        materialType: 'normal' as const,
      },
    }),
  );

  world.addEntity(plane);
  return plane;
}

function createCoordinate(world: World) {
  const coordinate = world.createEntity('object');
  coordinate.setLabel('coordinate');
  // prettier-ignore
  const coordinateVertex3D: Vertex3D[] = [
    // x axis - red
    { position: [0.0, 0.0, 0.0], color: [1.0, 0.0, 0.0, 1.0] },
    { position: [1.0, 0.0, 0.0], color: [1.0, 0.0, 0.0, 1.0] },
    // y axis - green
    { position: [0.0, 0.0, 0.0], color: [0.0, 1.0, 0.0, 1.0] },
    { position: [0.0, 1.0, 0.0], color: [0.0, 1.0, 0.0, 1.0] },
    // z axis - blue
    { position: [0.0, 0.0, 0.0], color: [0.0, 0.0, 1.0, 1.0] },
    { position: [0.0, 0.0, 1.0], color: [0.0, 0.0, 1.0, 1.0] },
  ];
  const indices = [0, 1, 2, 3, 4, 5];
  coordinate.addComponent(
    world.createComponent(Mesh3DComponent, {
      descriptor: {
        type: 'mesh',
        vertices: coordinateVertex3D,
        indices,
        primitiveType: 'line-list',
      },
    }),
  );
  coordinate.addComponent(world.createComponent(Transform3DComponent, { position: [0, 0, 0] }));
  coordinate.addComponent(
    world.createComponent(WebGPU3DRenderComponent, {
      material: { ...defaultMaterial, customShaderId: 'coordinate_shader' },
    }),
  );
  world.addEntity(coordinate);
  return coordinate;
}

// Create camera debug panel
