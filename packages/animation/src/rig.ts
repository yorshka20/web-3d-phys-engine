import { mat4 } from 'gl-matrix';
import type { AnimationClip } from './clip/types';
import type { ClothRig } from './cloth/cloth';
import type { FacialRig } from './facial/facial';
import type { HumanoidModelBinding } from './humanoid/binding';

/**
 * A model as animation sees it: the node hierarchy it poses, the clips that play on it, the
 * humanoid and face rigs bound to it, and the morph targets of its meshes. A loaded model
 * carries these among its other data (the renderer's GLTFModel).
 */
export interface AnimatedModel {
  // The scene graph, present only when the document is skinned or animated: posing needs the
  // node hierarchy alive, whereas a static model has its transforms flattened into instances.
  nodes?: RigNode[];
  roots?: number[]; // default-scene root node indices
  animations?: AnimationClip[];
  // The character's Unity Avatar bound to this hierarchy (attachHumanoidRig), which lets a
  // humanoid clip's muscle curves be solved into this skeleton's joints at play time.
  humanoid?: HumanoidModelBinding;
  // The character's face rig bound to this hierarchy (attachFacialRig): the resting emotion,
  // the blink, and the ctrl offsets a face clip's weights drive.
  facial?: FacialRig;
  // The character's bone cloth bound to this hierarchy (attachClothRig): the chains a solver
  // moves over the animated pose, and the colliders they keep out of.
  cloth?: ClothRig;
  meshes: readonly AnimatedMesh[];
  // The mesh-carrying nodes of the default scene, flattened
  instances: readonly AnimatedMeshInstance[];
}

export interface AnimatedMesh {
  // Morph targets (only on a mesh that has them): the default weights and the targets' names
  weights?: Float32Array;
  targetNames?: string[];
}

export interface AnimatedMeshInstance {
  meshIndex: number;
  // The node referencing the mesh, as an index into `nodes`
  node: number;
}

// A node keeps its local transform as TRS rather than a matrix: animation channels drive
// translation/rotation/scale independently, and a matrix would have to be decomposed back.
export interface RigNode {
  name: string;
  translation: [number, number, number];
  rotation: [number, number, number, number]; // quaternion xyzw
  scale: [number, number, number];
  children: number[]; // child node indices
}

/** Every node's model-space matrix in the model's rest pose (its nodes' own TRS), 16 per node. */
export function restWorldMatrices(model: AnimatedModel): Float32Array {
  const nodes = model.nodes ?? [];
  const out = new Float32Array(nodes.length * 16);
  const local = mat4.create();
  const visit = (index: number, parent: mat4 | undefined) => {
    const n = nodes[index];
    mat4.fromRotationTranslationScale(local, n.rotation, n.translation, n.scale);
    const world = out.subarray(index * 16, index * 16 + 16) as unknown as mat4;
    if (parent) mat4.multiply(world, parent, local);
    else mat4.copy(world, local);
    for (const child of n.children) visit(child, world);
  };
  for (const root of model.roots ?? []) visit(root, undefined);
  return out;
}

// Path -> node index for every node below the model's scene roots ("Bip001/Bip001_Pelvis").
export function nodePaths(
  nodes: readonly RigNode[],
  roots: readonly number[],
): Map<string, number> {
  const paths = new Map<string, number>();
  const visit = (index: number, prefix: string) => {
    for (const child of nodes[index].children) {
      const path = prefix ? `${prefix}/${nodes[child].name}` : nodes[child].name;
      paths.set(path, child);
      visit(child, path);
    }
  };
  for (const root of roots) {
    visit(root, '');
  }
  return paths;
}
