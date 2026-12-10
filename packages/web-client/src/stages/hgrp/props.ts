import { PlayerControlComponent } from '@ecs/components/movement/PlayerControlComponent';
import { RigidPropsComponent } from '@ecs/components/physics/RigidPropsComponent';
import type { RigidPropKind } from '@ecs/components/physics/RigidPropsComponent';
import { Transform3DComponent } from '@ecs/components/physics/Transform3DComponent';
import { ActiveCameraTag } from '@ecs/components/rendering/camera/ActiveCameraTag';
import { Camera3DComponent } from '@ecs/components/rendering/camera/Camera3DComponent';
import type { World } from '@ecs/core/ecs/World';
import { createRigidProps, scatterProps } from '@ecs/entities/rigidProps';
import { CollisionWorldSystem } from '@ecs/systems/physics/CollisionWorldSystem';
import { SystemPriorities } from '@ecs/constants/systemPriorities';
import type { Vec3 } from '@ecs/types/types';
import { GLTF_DEFAULT_MATERIAL, type GLTFMaterial } from '@renderer/assets/GltfModel';
import { hgrpStage } from './characters';
import { hgrpLeafLook } from './proceduralLooks';

// Loose props to try the physics on: leaves that air lifts, and boxes it barely moves

const LABEL = 'hgrp-loose-props';

function look(key: string, color: [number, number, number], roughness: number): GLTFMaterial {
  return {
    ...GLTF_DEFAULT_MATERIAL,
    baseColorFactor: [color[0], color[1], color[2], 1],
    metallicFactor: 0,
    roughnessFactor: roughness,
    materialKey: `hgrp-loose-props:${key}`,
  };
}

/** A leaf as a loose prop: what air lifts, drawn procedurally under `materialKey`. */
export function hgrpLeafProp(materialKey: string): RigidPropKind {
  return {
    id: 'leaf',
    halfExtents: [0.04, 0.001, 0.025],
    mass: 0.001,
    air: 'plate',
    material: hgrpLeafLook(materialKey),
  };
}

// Colours linear
const KINDS: RigidPropKind[] = [
  hgrpLeafProp('hgrp-loose-props:leaf'),
  {
    id: 'box',
    halfExtents: [0.06, 0.06, 0.06],
    mass: 0.3,
    air: 'body',
    material: look('box', [0.45, 0.3, 0.15], 0.6),
  },
];
const COUNTS = [320, 24];
// Metres: the disc they fall on, and how high above its ground they drop from
const RADIUS = 3;
const DROP = 1;

/** Whether the loose props are out. */
export function hgrpLooseProps(world: World): boolean {
  return world.getEntitiesWithComponents([RigidPropsComponent]).some((e) => e.getLabel() === LABEL);
}

/**
 * Drops the loose props around the controlled character (the camera's target when none is
 * controlled), or takes them away.
 */
export function setHGRPLooseProps(world: World, on: boolean): void {
  for (const entity of world.getEntitiesWithComponents([RigidPropsComponent])) {
    if (entity.getLabel() === LABEL) world.removeEntity(entity);
  }
  if (!on) return;
  const unit = hgrpStage.globalScale;
  const center = groundUnder(world, focusOf(world), unit);
  createRigidProps(world, {
    label: LABEL,
    unit,
    kinds: KINDS,
    props: scatterProps({
      center,
      radius: RADIUS * unit,
      height: DROP * unit,
      counts: COUNTS,
      seed: 1,
    }),
  });
}

function focusOf(world: World): Vec3 {
  const controlled = world.getEntitiesWithComponents([PlayerControlComponent])[0];
  const position = controlled?.tryGetComponent(Transform3DComponent)?.position;
  if (position) return [position[0], position[1], position[2]];
  const camera = world.getEntitiesWithComponents([ActiveCameraTag])[0];
  const target = camera?.tryGetComponent(Camera3DComponent)?.target;
  return target ? [target[0], target[1], target[2]] : [0, hgrpStage.groundY, 0];
}

// The ground below `point` (the floor's height where the collision world has none)
function groundUnder(world: World, point: Vec3, unit: number): Vec3 {
  const collision = world.getSystem<CollisionWorldSystem>(
    CollisionWorldSystem.systemName,
    SystemPriorities.RENDER,
  );
  const hit = collision?.castGround(
    [point[0], point[1] + 2 * unit, point[2]],
    [0, -1, 0],
    10 * unit,
  );
  return [point[0], hit ? hit.point[1] : hgrpStage.groundY, point[2]];
}
