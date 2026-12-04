import type { AnimationClip } from './clip/types';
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
