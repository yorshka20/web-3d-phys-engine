import type { GLTFMaterial } from '@renderer/assets/GltfModel';
import { Component } from '../../core/ecs/Component';
import type { Vec3 } from '../../types/types';

/**
 * How moving air acts on a prop: on a flat `plate` (a leaf) the air presses on its face, so a
 * gust lifts, tips and turns it; on a compact `body` it drags along the air's flow.
 */
export type RigidPropAir = 'plate' | 'body';

/** A kind of loose prop: a box of its own size, weight and look. */
export interface RigidPropKind {
  id: string;
  // Metres; a plate is thinnest along y
  halfExtents: Vec3;
  // Kilograms
  mass: number;
  air: RigidPropAir;
  material: GLTFMaterial;
}

/** One prop's starting pose, world units. */
export interface RigidProp {
  kind: number;
  position: Vec3;
  // Quaternion x, y, z, w
  rotation: [number, number, number, number];
}

export interface RigidPropsProps {
  // World units per metre
  unit: number;
  kinds: RigidPropKind[];
  props: RigidProp[];
}

/**
 * A field of loose props, each a dynamic rigid body in the collision world
 * (CollisionWorldSystem), simulated by PropDynamicsSystem and drawn as one instance batch a
 * kind (the entity's InstanceRenderComponent, batch i drawing kind i). One entity holds them all:
 * a prop has no transform, components or identity of its own beyond its index.
 */
export class RigidPropsComponent extends Component {
  static componentName = 'RigidProps';

  unit = 1;
  kinds: RigidPropKind[] = [];
  props: RigidProp[] = [];
  // Each prop's place in its kind's batch
  slots = new Int32Array(0);

  constructor(props: RigidPropsProps) {
    super(RigidPropsComponent.componentName);
    this.assign(props);
  }

  /** How many props there are of each kind. */
  counts(): number[] {
    const counts = this.kinds.map(() => 0);
    for (const prop of this.props) counts[prop.kind]++;
    return counts;
  }

  recreate(props: RigidPropsProps): void {
    this.reset();
    this.assign(props);
  }

  reset(): void {
    super.reset();
    this.unit = 1;
    this.kinds = [];
    this.props = [];
    this.slots = new Int32Array(0);
  }

  private assign({ unit, kinds, props }: RigidPropsProps): void {
    this.unit = unit;
    this.kinds = kinds;
    this.props = props;
    const next = kinds.map(() => 0);
    this.slots = Int32Array.from(props, (prop) => next[prop.kind]++);
  }
}
