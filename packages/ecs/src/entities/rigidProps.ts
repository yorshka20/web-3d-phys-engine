import { quat } from 'gl-matrix';
import { uniformFloat64 } from 'pure-rand/distribution/uniformFloat64';
import { uniformInt } from 'pure-rand/distribution/uniformInt';
import { mersenne } from 'pure-rand/generator/mersenne';
import { createGltfBox } from '@renderer/geometry/gltfBox';
import { createGltfGrid } from '@renderer/geometry/gltfGrid';
import { MESH_INSTANCE, MESH_INSTANCE_FLOATS, type InstanceBatch } from '@renderer/frame/types';
import {
  type RigidProp,
  type RigidPropKind,
  RigidPropsComponent,
} from '../components/physics/RigidPropsComponent';
import { InstanceRenderComponent } from '../components/rendering/InstanceRenderComponent';
import type { Component } from '../core/ecs/Component';
import type { Entity } from '../core/ecs/Entity';
import type { World } from '../core/ecs/World';
import type { Vec3 } from '../types/types';

export interface RigidPropsFieldProps {
  label: string;
  // World units per metre
  unit: number;
  kinds: RigidPropKind[];
  props: RigidProp[];
}

/**
 * A field of loose props (RigidPropsComponent): the collision world gives each a dynamic body,
 * PropDynamicsSystem moves them and writes their poses into the batches made here, one a kind.
 */
export function createRigidProps(
  world: World,
  props: RigidPropsFieldProps,
  // Further components of the field's entity (a PropEmitterComponent)
  extra: Component[] = [],
): Entity {
  const entity = world.createEntity('object');
  entity.setLabel(props.label);
  const field = world.createComponent(RigidPropsComponent, props) as RigidPropsComponent;
  const counts = field.counts();
  const live = field.liveCounts();
  const batches: InstanceBatch[] = props.kinds.map((kind, k) => {
    const halfExtents: Vec3 = [
      kind.halfExtents[0] * props.unit,
      kind.halfExtents[1] * props.unit,
      kind.halfExtents[2] * props.unit,
    ];
    const shaped = kind.material.materialType === 'procedural';
    return {
      batchKey: `rigidProps:${entity.numericId}:${k}`,
      entityId: entity.numericId,
      geometryId: shaped
        ? 'rigidProp:grid:6x6'
        : `rigidProp:box:${halfExtents[0]},${halfExtents[1]},${halfExtents[2]}`,
      // A shape's square is the unit grid, scaled by the pose (RigidPropsComponent.drawScale)
      geometryData: shaped ? createGltfGrid(6, 6) : createGltfBox(halfExtents),
      materialKey: kind.material.materialKey,
      material: kind.material,
      records: {
        kind: 'upload',
        count: live[k],
        data: new Float32Array(counts[k] * MESH_INSTANCE_FLOATS),
      },
    };
  });
  // The records' params stay as written here: PropDynamicsSystem writes the poses alone. A seed
  // for a procedural material, no atlas cell for a glTF one
  props.props.forEach((prop, i) => {
    const { records } = batches[prop.kind];
    if (records.kind !== 'upload') return;
    const shaped = props.kinds[prop.kind].material.materialType === 'procedural';
    records.data[field.slots[i] * MESH_INSTANCE_FLOATS + MESH_INSTANCE.params] = shaped
      ? (prop.seed ?? 0)
      : -1;
  });
  entity.addComponent(field);
  entity.addComponent(world.createComponent(InstanceRenderComponent, { batches }));
  for (const component of extra) entity.addComponent(component);
  world.addEntity(entity);
  return entity;
}

export interface ScatterProps {
  // World units: the disc's center on the ground and its radius; props drop from `height` above
  center: Vec3;
  radius: number;
  height: number;
  // How many of each kind
  counts: number[];
  seed: number;
}

/** Props of each kind laid at random over a disc, at random headings and tilts, to drop. */
export function scatterProps(props: ScatterProps): RigidProp[] {
  const generator = mersenne(props.seed);
  const next = () => uniformFloat64(generator);
  const out: RigidProp[] = [];
  const rotation = quat.create();
  props.counts.forEach((count, kind) => {
    for (let i = 0; i < count; i++) {
      // Uniform over the disc's area
      const r = props.radius * Math.sqrt(next());
      const a = 2 * Math.PI * next();
      quat.fromEuler(rotation, 360 * next(), 360 * next(), 360 * next());
      out.push({
        kind,
        seed: uniformInt(generator, 0, 0xffffff),
        position: [
          props.center[0] + r * Math.cos(a),
          props.center[1] + props.height * (0.5 + next()),
          props.center[2] + r * Math.sin(a),
        ],
        rotation: [rotation[0], rotation[1], rotation[2], rotation[3]],
      });
    }
  });
  return out;
}
