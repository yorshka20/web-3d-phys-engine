import { quat } from 'gl-matrix';
import { uniformFloat64 } from 'pure-rand/distribution/uniformFloat64';
import { mersenne } from 'pure-rand/generator/mersenne';
import { createGltfBox } from '@renderer/geometry/gltfBox';
import { MESH_INSTANCE_FLOATS, type InstanceBatch } from '@renderer/frame/types';
import {
  type RigidProp,
  type RigidPropKind,
  RigidPropsComponent,
} from '../components/physics/RigidPropsComponent';
import { InstanceRenderComponent } from '../components/rendering/InstanceRenderComponent';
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
export function createRigidProps(world: World, props: RigidPropsFieldProps): Entity {
  const entity = world.createEntity('object');
  entity.setLabel(props.label);
  const field = world.createComponent(RigidPropsComponent, props) as RigidPropsComponent;
  const counts = field.counts();
  const batches: InstanceBatch[] = props.kinds.map((kind, k) => {
    const halfExtents: Vec3 = [
      kind.halfExtents[0] * props.unit,
      kind.halfExtents[1] * props.unit,
      kind.halfExtents[2] * props.unit,
    ];
    return {
      batchKey: `rigidProps:${entity.numericId}:${k}`,
      entityId: entity.numericId,
      geometryId: `rigidProp:box:${halfExtents[0]},${halfExtents[1]},${halfExtents[2]}`,
      geometryData: createGltfBox(halfExtents),
      materialKey: kind.material.materialKey,
      material: kind.material,
      records: {
        kind: 'upload',
        count: counts[k],
        data: new Float32Array(counts[k] * MESH_INSTANCE_FLOATS),
      },
    };
  });
  entity.addComponent(field);
  entity.addComponent(world.createComponent(InstanceRenderComponent, { batches }));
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
