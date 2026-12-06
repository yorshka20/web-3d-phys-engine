/**
 * What the clip bake (tools/hgrp-cook, driven through clip-cook.mjs; docs/hgrp-clip-format.md)
 * is given about a character, read once per character: the bind pose of its FBX by node path
 * (readBindPose), the reach of every joint (readJointReach), the meshes the clips' object
 * curves address (readMeshTargets), and the skeleton document every clip glb is written on
 * (stripToSkeleton). The bake itself is described in the crate (src/bake.rs).
 */

import { PropertyType } from '@gltf-transform/core';
import { createModelIO } from './model-io.mjs';
import { mat4, quat, vec3 } from 'gl-matrix';
import {
  fbxHierarchy,
  fbxImpliedBinds,
  fbxPathsBelow,
  fbxRestWorlds,
  quaternionFromEulerXYZ,
} from './fbx-anim.mjs';
import { fbxClusterBinds, readFbx } from './fbx-read.mjs';
import { avatarHumanBoneNames } from './humanoid.mjs';

/**
 * Reduce a character document to the node hierarchy a clip needs: meshes, skins, materials,
 * textures and the accessors only they referenced go; nodes and the scene stay.
 */
export function stripToSkeleton(doc) {
  const root = doc.getRoot();
  // dispose() does not cascade: a mesh's primitives and morph targets outlive it and keep
  // their accessors referenced, so they go first.
  for (const mesh of root.listMeshes()) {
    for (const primitive of mesh.listPrimitives()) {
      for (const target of primitive.listTargets()) target.dispose();
      primitive.dispose();
    }
  }
  for (const list of [
    root.listAnimations(),
    root.listMeshes(),
    root.listSkins(),
    root.listMaterials(),
    root.listTextures(),
    root.listCameras(),
  ]) {
    for (const property of list) property.dispose();
  }
  for (const accessor of root.listAccessors()) {
    const referenced = accessor
      .listParents()
      .some((parent) => parent.propertyType !== PropertyType.ROOT);
    if (!referenced) accessor.dispose();
  }
  // The model's extensions encode the geometry that is gone (KHR_mesh_quantization,
  // EXT_meshopt_compression on a published model)
  for (const extension of root.listExtensionsUsed()) extension.dispose();
}

// The joint the body hangs from: of the skinned joints, the one with the most skinned joints
// below it (the pelvis of a biped — `Bip001` on these rigs, found without naming it). A clip
// that keys it moves the body; one that does not is an overlay for secondary bones — cloth,
// hair, sleeves — which the export ships as short fragments meant to be layered, and which
// played alone leave the body in bind pose with its cloth flung a metre away.
export function skinBodyRoot(doc) {
  const skinned = new Set();
  for (const skin of doc.getRoot().listSkins())
    for (const joint of skin.listJoints()) skinned.add(joint);
  let best;
  let bestCount = -1;
  const count = (node) => {
    let n = 0;
    const stack = [...node.listChildren()];
    while (stack.length > 0) {
      const child = stack.pop();
      if (skinned.has(child)) n++;
      stack.push(...child.listChildren());
    }
    return n;
  };
  for (const joint of skinned) {
    const n = count(joint);
    if (n > bestCount) {
      bestCount = n;
      best = joint;
    }
  }
  return best;
}

// Blender suffixes a duplicate name with .001, .002, ...; the FBX keeps the plain name and
// tells the nodes apart by their place in the hierarchy, which the path does too.
function plainName(node) {
  return node.getName().replace(/\.\d{3}$/, '');
}

// glb node -> name path below `top`, and the reverse map
export function glbPathsBelow(top) {
  const byNode = new Map();
  const byPath = new Map();
  const visit = (node, prefix) => {
    for (const child of node.listChildren()) {
      const path = prefix ? `${prefix}/${plainName(child)}` : plainName(child);
      byNode.set(child, path);
      if (!byPath.has(path)) byPath.set(path, child);
      visit(child, path);
    }
  };
  visit(top, '');
  return { byNode, byPath };
}

function glbRestWorlds(top) {
  const worlds = new Map();
  const local = mat4.create();
  const stack = [[top, undefined]];
  while (stack.length > 0) {
    const [node, parent] = stack.pop();
    mat4.fromRotationTranslationScale(
      local,
      node.getRotation(),
      node.getTranslation(),
      node.getScale(),
    );
    const world = mat4.create();
    if (parent) mat4.multiply(world, worlds.get(parent), local);
    else mat4.copy(world, local);
    worlds.set(node, world);
    for (const child of node.listChildren()) stack.push([child, node]);
  }
  return worlds;
}

/**
 * Per node path below the scene root: the distance, in metres at rest, from the node to the
 * farthest point it moves — its descendants, the vertices it skins, the rigid meshes below it,
 * and `mounted` (path -> radius of what is mounted on that node at play time, the library
 * weapon on a socket). The key reduction's tolerance scales with it (the bake's ERROR_BOUND, tools/hgrp-cook). Read it from
 * the full character glb: the model a clip is baked on has its mounts removed.
 */
export async function readJointReach(glbPath, mounted = new Map()) {
  const { top, reach } = await measureReach(glbPath, mounted);
  const byPath = new Map();
  for (const [node, path] of glbPathsBelow(top).byNode) byPath.set(path, reach.get(node));
  return byPath;
}

/** The distance from the scene origin to the farthest vertex of a glb at rest (a weapon's). */
export async function readGeometryRadius(glbPath) {
  const { top, reach, rest } = await measureReach(glbPath, new Map());
  const world = rest.get(top);
  return Math.hypot(world[12], world[13], world[14]) + reach.get(top);
}

// Per node of the glb's one scene root, the root included: readJointReach's distance
async function measureReach(glbPath, mounted) {
  const doc = await createModelIO().read(glbPath);
  const root = doc.getRoot();
  const tops = (root.getDefaultScene() ?? root.listScenes()[0])?.listChildren() ?? [];
  if (tops.length !== 1)
    throw new Error(`${glbPath}: expected one scene root, found ${tops.length}`);
  const top = tops[0];
  const { byPath } = glbPathsBelow(top);
  const rest = glbRestWorlds(top);
  const position = (node) => {
    const world = rest.get(node);
    return [world[12], world[13], world[14]];
  };
  // Per node: the farthest point it carries directly, from its own origin
  const own = new Map();
  const extend = (node, distance) => own.set(node, Math.max(own.get(node) ?? 0, distance));
  for (const [path, radius] of mounted) {
    const node = byPath.get(path);
    if (!node) throw new Error(`${glbPath}: no node ${path} to mount on`);
    extend(node, radius);
  }
  const point = vec3.create();
  const transform = mat4.create();
  for (const node of rest.keys()) {
    const mesh = node.getMesh();
    if (!mesh) continue;
    const skin = node.getSkin();
    const joints = skin?.listJoints();
    const inverseBinds = skin?.getInverseBindMatrices()?.getArray();
    const jointTransforms = joints?.map((joint, j) =>
      mat4.multiply(mat4.create(), rest.get(joint), inverseBinds.subarray(j * 16, j * 16 + 16)),
    );
    for (const primitive of mesh.listPrimitives()) {
      const positions = primitive.getAttribute('POSITION');
      if (!positions) continue;
      const element = [0, 0, 0];
      if (!skin) {
        const origin = position(node);
        for (let v = 0; v < positions.getCount(); v++) {
          vec3.transformMat4(point, positions.getElement(v, element), rest.get(node));
          extend(node, vec3.distance(point, origin));
        }
        continue;
      }
      const influences = [];
      for (let set = 0; primitive.getAttribute(`JOINTS_${set}`); set++) {
        influences.push([
          primitive.getAttribute(`JOINTS_${set}`),
          primitive.getAttribute(`WEIGHTS_${set}`),
        ]);
      }
      const ids = [0, 0, 0, 0];
      const weights = [0, 0, 0, 0];
      for (let v = 0; v < positions.getCount(); v++) {
        positions.getElement(v, element);
        for (const [jointsAccessor, weightsAccessor] of influences) {
          jointsAccessor.getElement(v, ids);
          weightsAccessor.getElement(v, weights);
          for (let k = 0; k < 4; k++) {
            if (!(weights[k] > 0)) continue;
            const joint = joints[ids[k]];
            mat4.copy(transform, jointTransforms[ids[k]]);
            vec3.transformMat4(point, element, transform);
            extend(joint, vec3.distance(point, position(joint)));
          }
        }
      }
    }
  }
  const reach = new Map();
  for (const node of rest.keys()) {
    const origin = position(node);
    let farthest = 0;
    const stack = [node];
    while (stack.length > 0) {
      const below = stack.pop();
      farthest = Math.max(farthest, vec3.distance(position(below), origin) + (own.get(below) ?? 0));
      stack.push(...below.listChildren());
    }
    reach.set(node, farthest);
  }
  return { top, reach, rest };
}

/**
 * The character's bind pose in FBX frames, by node path below the prefab root: a skinned
 * bone's world matrix is its skin cluster's TransformLink; a node nothing is skinned to takes
 * the bind its skinned children imply (fbxImpliedBinds), and one without such children (IK
 * targets, sockets, nubs) hangs off its parent's bind by its own rest offset. The node
 * defaults alone are NOT the bind pose — the export leaves the prefab in a T-pose while the
 * meshes were skinned in an A-pose 0.4 m away at the hands — and the glb's rest is the latter.
 *
 * A bone skinned by several meshes can carry different bind matrices in their clusters (LOD
 * meshes and props were bound in another pose, metres away); the glb was built from one of
 * them, so the candidate closest to the glb's rest world matrix is the one the joint frames
 * are relative to. `modelGlbPath` supplies that rest.
 */
export async function readBindPose(modelFbxPath, modelGlbPath) {
  const tree = readFbx(modelFbxPath);
  const hierarchy = fbxHierarchy(tree);
  if (hierarchy.roots.length !== 1) {
    throw new Error(`${modelFbxPath}: expected one root node, found ${hierarchy.roots.length}`);
  }
  const clusterBinds = fbxClusterBinds(tree);
  const fbxPaths = fbxPathsBelow(hierarchy.roots[0]);
  const pathOfId = new Map([...fbxPaths].map(([path, node]) => [node.id, path]));

  const modelDoc = await createModelIO().read(modelGlbPath);
  const modelRoot = modelDoc.getRoot();
  const tops = (modelRoot.getDefaultScene() ?? modelRoot.listScenes()[0])?.listChildren() ?? [];
  if (tops.length !== 1) {
    throw new Error(`${modelGlbPath}: expected one scene root, found ${tops.length}`);
  }
  const glbPaths = glbPathsBelow(tops[0]);
  const glbRest = glbRestWorlds(tops[0]);

  // A skinned node's bind is one of its clusters
  const skinnedWorlds = new Map();
  const ambiguous = [];
  for (const node of hierarchy.nodes.values()) {
    const candidates = clusterBinds.get(node.id);
    if (candidates) {
      const glbNode = glbPaths.byPath.get(pathOfId.get(node.id));
      const rest = glbNode ? glbRest.get(glbNode) : undefined;
      let best = candidates[0];
      let bestDifference = rest ? Infinity : 0;
      if (rest) {
        for (const candidate of candidates) {
          let difference = 0;
          for (let i = 0; i < 16; i++)
            difference = Math.max(difference, Math.abs(candidate[i] - rest[i]));
          if (difference < bestDifference) {
            bestDifference = difference;
            best = candidate;
          }
        }
      }
      // A joint none of whose clusters matches the glb's rest was moved onto its parent's frame
      // by the converter (convert.mjs alignBindFrames: only meshes bound in another frame held
      // it), so the glb rest IS its bind — the clusters describe those meshes, not the skeleton
      if (bestDifference > 1e-3) {
        ambiguous.push(`${node.name} (${bestDifference.toFixed(3)})`);
        skinnedWorlds.set(node.id, mat4.clone(rest));
      } else {
        skinnedWorlds.set(node.id, mat4.clone(best));
      }
    }
  }
  const skinned = skinnedWorlds.size;
  // An unskinned node with skinned children was bound where they imply (convert.mjs
  // alignBindFrames rests the glb joint there); any other hangs off its parent's bind by its
  // own default offset
  const { binds: implied } = fbxImpliedBinds(
    hierarchy,
    (node) => skinnedWorlds.get(node.id),
    avatarHumanBoneNames(modelFbxPath),
  );
  const worlds = new Map();
  const local = mat4.create();
  const r = quat.create();
  const stack = [...hierarchy.roots];
  while (stack.length > 0) {
    const node = stack.pop();
    let world = skinnedWorlds.get(node.id) ?? implied.get(node.id);
    if (!world) {
      quaternionFromEulerXYZ(r, node.rotation);
      mat4.fromRotationTranslationScale(local, r, node.translation, node.scale);
      world = mat4.create();
      if (node.parent) mat4.multiply(world, worlds.get(node.parent.id), local);
      else mat4.copy(world, local);
    }
    worlds.set(node.id, world);
    for (const child of node.children) stack.push(child);
  }
  const byPath = new Map();
  for (const [path, node] of fbxPaths) byPath.set(path, worlds.get(node.id));
  // The node defaults themselves — the prefab's T-pose — keyed the same way; the humanoid
  // path relates the Avatar's skeleton to the FBX's through them (humanoid.mjs).
  const defaults = fbxRestWorlds(hierarchy);
  const restByPath = new Map();
  for (const [path, node] of fbxPaths) restByPath.set(path, defaults.get(node.id));
  // The glb's rest world matrices by the same paths: with `byPath`, the per-joint frame change
  // the bake applies and the Avatar binding ships
  const glbRestByPath = new Map();
  for (const [path, node] of glbPaths.byPath) glbRestByPath.set(path, glbRest.get(node));
  return {
    rootName: hierarchy.roots[0].name,
    // The prefab root's own FBX transform: the frame the glb's scene root stands for
    rootWorld: worlds.get(hierarchy.roots[0].id),
    byPath,
    restByPath,
    glbRestByPath,
    skinned,
    nodes: hierarchy.nodes.size,
    ambiguous,
  };
}

/**
 * The fixed change from a node's FBX frame to its glb frame, fbxBind⁻¹ · glbRest, as a rotation
 * and translation: a pose written in the FBX's (Unity's, mirrored in x) local terms becomes the
 * glb's as `frame(parent)⁻¹ · local · frame(node)` — the change the clip bake (tools/hgrp-cook) applies to
 * every clip node. Blender re-frames bones it builds from a cluster and nodes that are no
 * skinned joint, so this is not the identity in general. Throws when the node is missing or the
 * change scales.
 */
export function bindFrame(bindPose, nodePath) {
  const bind = bindPose.byPath.get(nodePath);
  const rest = bindPose.glbRestByPath.get(nodePath);
  if (!bind || !rest) throw new Error(`no node ${nodePath} on both the FBX and the glb`);
  const frame = mat4.multiply(mat4.create(), mat4.invert(mat4.create(), bind), rest);
  const scale = mat4.getScaling(vec3.create(), frame);
  if (Math.max(...scale.map((s) => Math.abs(s - 1))) > 1e-3) {
    throw new Error(`${nodePath}: the glb frame is scaled against the FBX's (${scale.join(', ')})`);
  }
  return {
    rotation: quat.normalize(quat.create(), mat4.getRotation(quat.create(), frame)),
    translation: mat4.getTranslation(vec3.create(), frame),
  };
}

/** The log line for readBindPose's `ambiguous` bones, or undefined when there are none. */
export function describeAmbiguousBinds(bindPose) {
  const { ambiguous } = bindPose;
  if (ambiguous.length === 0) return undefined;
  return (
    `[clips] ${ambiguous.length} bones have no cluster bind matching the glb rest; the glb rest ` +
    `is their bind (first: ${ambiguous.slice(0, 3).join(', ')})`
  );
}

/**
 * The meshes of a converted model as the clips' object curves address them: per glb node with
 * a mesh, its node path below the scene root (the path the engine joins clips by), the Unity
 * path of the same object below the prefab root, and its morph target names. Blender lifts a
 * skinned mesh out of its FBX parents (pelica's `Mesh_all/lod0/S_wpn_misc_0004_02_lod0` lands
 * under the prefab root), so the Unity path is looked up in the FBX by the mesh node's name,
 * which is unique among a prefab's objects.
 */
export async function readMeshTargets(glbPath, fbxPath) {
  const doc = await createModelIO().read(glbPath);
  const root = doc.getRoot();
  const tops = (root.getDefaultScene() ?? root.listScenes()[0])?.listChildren() ?? [];
  if (tops.length !== 1) throw new Error(`${glbPath}: expected one scene root`);
  const { roots } = fbxHierarchy(readFbx(fbxPath));
  if (roots.length !== 1) throw new Error(`${fbxPath}: expected one root node`);
  const fbxByName = new Map();
  for (const [fbxPath_, node] of fbxPathsBelow(roots[0])) {
    fbxByName.set(node.name, fbxByName.has(node.name) ? null : fbxPath_);
  }
  const targets = [];
  const visit = (node, prefix) => {
    for (const child of node.listChildren()) {
      const nodePath = prefix ? `${prefix}/${child.getName()}` : child.getName();
      const mesh = child.getMesh();
      if (mesh) {
        const unityPath = fbxByName.get(plainName(child));
        if (unityPath) {
          targets.push({
            node: nodePath,
            unityPath,
            targetNames: mesh.getExtras()?.targetNames ?? [],
          });
        }
      }
      visit(child, nodePath);
    }
  };
  visit(tops[0], '');
  return targets;
}
