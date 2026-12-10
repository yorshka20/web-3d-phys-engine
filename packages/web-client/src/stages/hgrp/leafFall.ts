import { PropEmitterComponent } from '@ecs/components/physics/PropEmitterComponent';
import { RigidPropsComponent } from '@ecs/components/physics/RigidPropsComponent';
import type { Entity } from '@ecs/core/ecs/Entity';
import type { World } from '@ecs/core/ecs/World';
import { createRigidProps } from '@ecs/entities/rigidProps';
import type { ProceduralMaterial, ProceduralParams } from '@renderer/material/procedural';
import type { ParamSchema, ParamValues } from '@renderer/params/schema';
import { hgrpStage } from './characters';
import {
  LEAF_PALETTE_NAMES,
  LEAF_PALETTES,
  type LeafPalette,
  leafPaletteColors,
} from './proceduralLooks';
import { hgrpLeafProp } from './props';

// Leaves that fall about the character while the weather's leavesFalling asks for them, and
// stay where they land: loose props the wind, walking and skills move like the others

const LABEL = 'hgrp-leaf-fall';
// Metres: the disc about the character they are let go over, and how high above it
const RADIUS = 6;
const HEIGHT = 5;

/**
 * The leaf fall's settings. They live on its entity (the emitter's rate and sizes, the field's
 * capacity, the look's palette), so this block is read from and written to the world.
 */
export const LEAF_FALL_PARAMS = {
  // Leaves a second
  rate: { type: 'f32', default: 12, min: 0, max: 300, step: 1 },
  // How many can lie about before the oldest falls again; changing it clears the ground
  capacity: { type: 'i32', default: 1500, min: 100, max: 20000, step: 100 },
  // Times a leaf's size, drawn per leaf
  size: { type: 'range', default: [0.7, 1.4], min: 0.2, max: 3, step: 0.05 },
  palette: { type: 'enum', options: LEAF_PALETTE_NAMES, default: 'mixed' as LeafPalette },
} as const satisfies ParamSchema;

export type LeafFallSettings = ParamValues<typeof LEAF_FALL_PARAMS>;

function leafFallOf(world: World): Entity | undefined {
  return world
    .getEntitiesWithComponents([RigidPropsComponent, PropEmitterComponent])
    .find((entity) => entity.getLabel() === LABEL);
}

function leafMaterialOf(entity: Entity): Extract<ProceduralMaterial, { shape: 'leaf' }> {
  const field = entity.getComponent<RigidPropsComponent>(RigidPropsComponent.componentName);
  return field.kinds[0].material as Extract<ProceduralMaterial, { shape: 'leaf' }>;
}

function samePalette(a: readonly (readonly number[])[], b: readonly (readonly number[])[]) {
  return a.length === b.length && a.every((color, i) => color.every((v, k) => v === b[i][k]));
}

function build(
  world: World,
  capacity: number,
  rate: number,
  size: [number, number],
  look: Partial<ProceduralParams<'leaf'>>,
): void {
  const unit = hgrpStage.globalScale;
  const kind = hgrpLeafProp('hgrp-leaf-fall:leaf');
  (kind.material as Extract<ProceduralMaterial, { shape: 'leaf' }>).params = look;
  createRigidProps(
    world,
    {
      label: LABEL,
      unit,
      kinds: [kind],
      props: Array.from({ length: capacity }, (_, i) => ({
        kind: 0,
        position: [0, 0, 0],
        rotation: [0, 0, 0, 1],
        seed: (i * 2654435761) >>> 8,
        dormant: true,
      })),
    },
    [
      world.createComponent(PropEmitterComponent, {
        source: 'leaves',
        rate,
        size,
        radius: RADIUS * unit,
        height: HEIGHT * unit,
        seed: 11,
      }),
    ],
  );
}

export function installHGRPLeafFall(world: World): void {
  const { capacity, rate, size, palette } = LEAF_FALL_PARAMS;
  build(world, capacity.default, rate.default, [...size.default], {
    palette: leafPaletteColors(palette.default),
  });
}

export function hgrpLeafFall(world: World): LeafFallSettings | undefined {
  const entity = leafFallOf(world);
  if (!entity) return undefined;
  const emitter = entity.getComponent<PropEmitterComponent>(PropEmitterComponent.componentName);
  const field = entity.getComponent<RigidPropsComponent>(RigidPropsComponent.componentName);
  const colors = leafMaterialOf(entity).params.palette ?? [];
  const palette =
    LEAF_PALETTE_NAMES.find((name) => samePalette(LEAF_PALETTES[name], colors)) ??
    LEAF_FALL_PARAMS.palette.default;
  return {
    rate: emitter.rate,
    capacity: field.props.length,
    size: [emitter.size[0], emitter.size[1]],
    palette,
  };
}

export function setHGRPLeafFall<K extends keyof LeafFallSettings>(
  world: World,
  name: K,
  value: LeafFallSettings[K],
): void {
  const entity = leafFallOf(world);
  if (!entity) return;
  const emitter = entity.getComponent<PropEmitterComponent>(PropEmitterComponent.componentName);
  const material = leafMaterialOf(entity);
  switch (name) {
    case 'rate':
      emitter.rate = value as number;
      break;
    case 'size':
      emitter.size = [...(value as [number, number])];
      break;
    case 'palette':
      material.params.palette = leafPaletteColors(value as LeafPalette);
      break;
    case 'capacity':
      world.removeEntity(entity);
      build(world, value as number, emitter.rate, [...emitter.size], { ...material.params });
      break;
  }
}

/** The leaves' look (the leaf shape's parameters other than its palette), edited in place. */
export function hgrpLeafLookParams(world: World): Partial<ProceduralParams<'leaf'>> | undefined {
  const entity = leafFallOf(world);
  return entity && leafMaterialOf(entity).params;
}
