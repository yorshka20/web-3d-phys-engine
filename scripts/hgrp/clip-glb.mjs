/**
 * Bake an exported clip FBX onto a character glb's skeleton (docs/hgrp-clip-format.md).
 *
 * A clip FBX holds the character's node hierarchy — plain nodes in the FBX's own frames,
 * under the prefab root and whatever wrapper the export put above it — and one animation
 * take. The character glb's joints are the same hierarchy in Blender's BONE frames (the
 * armature importer re-orients every bone), so a clip node's local transform cannot be
 * copied onto its joint: the two frames differ by a fixed per-node basis change, and the
 * engine composes a clip's local TRS down the model's hierarchy.
 *
 * The bake removes that difference without knowing either convention. The character FBX's
 * node defaults are the bind pose the glb was built from, so for every joint the fixed offset
 * between its FBX frame and its glb frame is D(n) = P_fbx(n)^-1 * W_glb(n) — both rest world
 * matrices, in the one world the two files share (the glb's world equals the FBX's; Blender
 * parks the axis conversion on the scene root and compensates it in the bone frames). At any
 * time the joint's world transform is then W_fbx(n, t) * D(n), evaluated from the clip FBX's
 * curves (fbx-anim.mjs), and walking the model hierarchy top-down turns that into the joint's
 * local TRS. A node the clip does not drive composes to its rest transform by construction.
 * The output is the model's node hierarchy (meshes, skins, materials stripped) plus one
 * animation named after the clip, keys reduced to what LINEAR interpolation cannot reproduce.
 *
 * A humanoid clip's body is not in its FBX curves and is not baked here either: its muscle,
 * root, goal and parameter curves ship in the same glb as channel-less samplers named from the
 * animation's `extras.HGRP_humanoid` (writeHumanoidExtras), and the engine solves them against
 * whichever character plays the clip. The FBX curves still bake the secondary bones.
 */

import { NodeIO, PropertyType } from '@gltf-transform/core';
import { mat4, quat, vec3 } from 'gl-matrix';
import {
  fbxClipEvaluator,
  fbxHierarchy,
  fbxImpliedBinds,
  fbxPathsBelow,
  fbxRestWorlds,
  fbxTakeName,
  fbxTimeline,
  quaternionFromEulerXYZ,
} from './fbx-anim.mjs';
import { createClipIO, writeClip } from './clip-io.mjs';
import { fbxClusterBinds, readFbx } from './fbx-read.mjs';
import { avatarHumanBoneNames, Humanoid, mirrored } from './humanoid.mjs';

// How far, in metres, key reduction may move any point a joint carries. A bound on a joint's
// own channel values is not one: the same 0.1° is invisible at a finger and a millimetre at the
// end of a tail, and every joint of a chain errs independently, so the errors sum into a jitter
// along hair, tails and the props they hold. Each channel's tolerance is therefore derived from
// the joint's reach (readJointReach). A unit quaternion whose components are each within δ is
// within an angle of 4δ, which moves a point at distance r by at most 4δr.
const ERROR_BOUND = 1e-4;
const channelTolerance = {
  rotation: (reach) => Math.min(MAX_ROTATION_TOLERANCE, ERROR_BOUND / (4 * reach)),
  translation: () => ERROR_BOUND / Math.sqrt(3),
  scale: (reach) => Math.min(MAX_SCALE_TOLERANCE, ERROR_BOUND / (Math.sqrt(3) * reach)),
};
// A joint that carries no geometry may still be read for its orientation (a light rig's
// follower anchor), so its rotation is held to a tenth of a degree even with nothing to move.
const MAX_ROTATION_TOLERANCE = 1e-3;
const MAX_SCALE_TOLERANCE = 1e-4;
const ACCESSOR_TYPE = { rotation: 'VEC4', translation: 'VEC3', scale: 'VEC3' };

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
}

/**
 * Drop keys that the surrounding LINEAR segment already reproduces within `tolerance`. Most
 * joints of a character clip hold still, so this is the difference between a 6MB animation
 * and a few hundred KB.
 *
 * Greedy: from the last kept key (the anchor), a candidate is dropped while the segment from
 * the anchor to the key after it reproduces every key in between. That segment reproduces a
 * probe p within the tolerance exactly when its slope s satisfies
 * |v_a + s (t_p - t_a) - v_p| <= tol, an interval of slopes per probe and component, so the
 * test is a running intersection of those intervals — one probe added per candidate — rather
 * than a re-check of every probe since the anchor, which made a joint that holds still for a
 * whole clip quadratic in its frame count. Probes at the anchor's own time (the clamped last
 * frames repeat a time) constrain the value, not the slope.
 */
export function reduceKeys(times, values, stride, tolerance) {
  const count = times.length;
  if (count <= 2) {
    return { times, values };
  }
  const kept = [0];
  const low = new Float64Array(stride);
  const high = new Float64Array(stride);
  let anchor = 0;
  let valueFits = true;
  const restartAt = (key) => {
    anchor = key;
    low.fill(-Infinity);
    high.fill(Infinity);
    valueFits = true;
  };
  restartAt(0);
  for (let candidate = 1; candidate < count - 1; candidate++) {
    const dt = times[candidate] - times[anchor];
    for (let c = 0; c < stride; c++) {
      const offset = values[candidate * stride + c] - values[anchor * stride + c];
      if (dt > 0) {
        low[c] = Math.max(low[c], (offset - tolerance) / dt);
        high[c] = Math.min(high[c], (offset + tolerance) / dt);
      } else if (Math.abs(offset) > tolerance) {
        valueFits = false;
      }
    }
    const next = candidate + 1;
    const span = times[next] - times[anchor];
    let fits = valueFits;
    for (let c = 0; c < stride && fits && span > 0; c++) {
      const slope = (values[next * stride + c] - values[anchor * stride + c]) / span;
      if (slope < low[c] || slope > high[c]) fits = false;
    }
    if (!fits) {
      kept.push(candidate);
      restartAt(candidate);
    }
  }
  kept.push(count - 1);

  const outTimes = new Float32Array(kept.length);
  const outValues = new Float32Array(kept.length * stride);
  for (let i = 0; i < kept.length; i++) {
    outTimes[i] = times[kept[i]];
    outValues.set(values.subarray(kept[i] * stride, kept[i] * stride + stride), i * stride);
  }
  return { times: outTimes, values: outValues };
}

// The joint the body hangs from: of the skinned joints, the one with the most skinned joints
// below it (the pelvis of a biped — `Bip001` on these rigs, found without naming it). A clip
// that keys it moves the body; one that does not is an overlay for secondary bones — cloth,
// hair, sleeves — which the export ships as short fragments meant to be layered, and which
// played alone leave the body in bind pose with its cloth flung a metre away.
function skinBodyRoot(doc) {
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
 * weapon on a socket). The key reduction's tolerance scales with it (ERROR_BOUND). Read it from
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
  const doc = await new NodeIO().read(glbPath);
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

  const modelDoc = await new NodeIO().read(modelGlbPath);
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
 * glb's as `frame(parent)⁻¹ · local · frame(node)` — the change bakeClipOntoModel applies to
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

/**
 * A node's bind pose relative to its parent's: `parentBind⁻¹ · bind`, the parent being the
 * prefab root (readBindPose rootWorld) for a node directly below it.
 */
function bindLocal(bindPose, nodePath, bind) {
  const slash = nodePath.lastIndexOf('/');
  const parent = slash < 0 ? bindPose.rootWorld : bindPose.byPath.get(nodePath.slice(0, slash));
  if (!parent) throw new Error(`no bind pose for the parent of ${nodePath}`);
  return mat4.multiply(mat4.create(), mat4.invert(mat4.create(), parent), bind);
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
 * Bake the clip FBX at `clipFbxPath` onto `modelDoc`'s hierarchy, in place: `modelDoc` loses
 * its meshes and gains one animation. `bindPose` is readBindPose() of the character FBX.
 * `animatorName` names the clip node that corresponds to the model's prefab root (the export's
 * manifest calls it the animator); when absent, the clip node named like the model's scene
 * root is used. `humanoid` — `{ rig, sidecar }` from humanoid.mjs — makes it a humanoid clip:
 * the body stays out of the channels and the sidecar's muscle, root and goal curves
 * ship as channel-less samplers referenced from the animation's `extras.HGRP_humanoid`
 * (docs/hgrp-humanoid-animation.md §4), solved by the engine against the character the clip
 * plays on; the timeline is then the sidecar's frame grid. `facial` — a face clip from
 * facial.mjs readFacialClip — ships the face controllers' weight curves the same way, under
 * `extras.HGRP_facial`, on their own timeline. The Animator parameters — from the humanoid
 * sidecar, or `curves` (humanoid.mjs readClipCurves) for a generic clip — ship under
 * `extras.HGRP_parameters`.
 */
export function bakeClipOntoModel(
  modelDoc,
  clipFbxPath,
  bindPose,
  { name, animatorName, humanoid, facial, curves, reach, meshTargets, events, reference } = {},
) {
  if (!reach) throw new Error("bakeClipOntoModel needs the joints' reach (readJointReach)");
  const bodyRoot = skinBodyRoot(modelDoc);
  stripToSkeleton(modelDoc);
  const modelRoot = modelDoc.getRoot();
  const scene = modelRoot.getDefaultScene() ?? modelRoot.listScenes()[0];
  const modelTops = scene?.listChildren() ?? [];
  if (modelTops.length !== 1) {
    throw new Error(`expected one scene root on the model, found ${modelTops.length}`);
  }
  const modelTop = modelTops[0];
  const modelPaths = glbPathsBelow(modelTop);
  const reachOf = (node) => {
    const value = reach.get(modelPaths.byNode.get(node));
    if (value === undefined) {
      throw new Error(`no reach for ${modelPaths.byNode.get(node) ?? node.getName()}`);
    }
    return value;
  };
  const modelRest = glbRestWorlds(modelTop);
  const modelParents = new Map();
  for (const node of modelRoot.listNodes()) {
    for (const child of node.listChildren()) modelParents.set(child, node);
  }

  const clipTree = readFbx(clipFbxPath);
  // A humanoid clip is sampled on its sidecar's grid: the FBX curves only cover the secondary
  // bones and may end before the body does — or key none at all (camille's tail_u / tail_d move
  // only through muscles), so neither a key in the FBX nor a driven node is required of it.
  const sidecar = humanoid?.sidecar;
  const timeline = sidecar ? undefined : fbxTimeline(clipTree);
  const evaluator = fbxClipEvaluator(clipTree);
  const fbxNodes = [...evaluator.nodes.values()];
  // The export may wrap the prefab in a node of the same name (jsspsi's clips nest
  // `chr_0036_jsspsi_postmodel` inside `chr_0036_jsspsi_postmodel`), so of the nodes carrying
  // the animator's name the one whose subtree matches the model's paths is the join point.
  const wanted = new Set([animatorName, modelTop.getName()].filter(Boolean));
  let clipTop;
  let clipPaths;
  let bestMatches = -1;
  for (const candidate of fbxNodes.filter((node) => wanted.has(node.name))) {
    const paths = fbxPathsBelow(candidate);
    let matches = 0;
    for (const path of paths.keys()) if (modelPaths.byPath.has(path)) matches++;
    if (matches > bestMatches) {
      bestMatches = matches;
      clipTop = candidate;
      clipPaths = paths;
    }
  }
  if (!clipTop) {
    throw new Error(`the clip has no node named ${[...wanted].join(' or ')} to join on`);
  }
  const isDriven = (clipNode) => evaluator.driven.has(clipNode.id);

  // Per matched joint: the clip node driving it and the fixed frame offset D(n). A clip node
  // the curves leave alone is held at the model's bind pose while the FBX is evaluated, not at
  // the clip file's own default: the glb composes such a node to its rest, which is that bind
  // pose, and a driven child's local transform is only right if both sides agree on the
  // parent. A humanoid clip's FBX leaves the whole body undriven (the muscles pose it at play
  // time), so the twist helpers, fingers and hair under it depend on this. The node is held at
  // its bind pose relative to its parent, not in the world: under a driven parent it must
  // follow it (laevat's undriven Face_Head under the animated head — held in the world, every
  // face bone below it turned against the head by as much as the head turned).
  const matched = new Map();
  const unmatched = [];
  const restOverrides = new Map();
  let unposed = 0;
  for (const [path, clipNode] of clipPaths) {
    const modelNode = modelPaths.byPath.get(path);
    const driven = isDriven(clipNode);
    if (!modelNode) {
      if (driven) unmatched.push(path);
      continue;
    }
    const pose = bindPose.byPath.get(path);
    if (!driven) {
      if (pose) restOverrides.set(clipNode.id, bindLocal(bindPose, path, pose));
      continue;
    }
    if (!pose) {
      unposed++;
      continue;
    }
    const offset = mat4.invert(mat4.create(), pose);
    mat4.multiply(offset, offset, modelRest.get(modelNode));
    matched.set(modelNode, { clipNode, offset });
  }
  if (unposed > 0) {
    throw new Error(`${unposed} driven joints have no bind pose in the character FBX`);
  }
  if (matched.size === 0 && !sidecar) {
    throw new Error(
      `no driven clip node matches the model below ${clipTop.name} (${unmatched.length} driven, first ${unmatched[0]})`,
    );
  }

  const grid = sidecar
    ? { start: sidecar.start, fps: sidecar.sampleRate, frameCount: sidecar.frames }
    : {
        start: timeline.start,
        fps: timeline.fps,
        frameCount: Math.round((timeline.stop - timeline.start) * timeline.fps) + 1,
      };
  const frameCount = grid.frameCount;
  const times = Float32Array.from({ length: frameCount }, (_, i) =>
    sidecar ? grid.start + i / grid.fps : Math.min(grid.start + i / grid.fps, timeline.stop),
  );
  const out = new Map(
    [...matched.keys()].map((node) => [
      node,
      {
        translation: new Float32Array(frameCount * 3),
        rotation: new Float32Array(frameCount * 4),
        scale: new Float32Array(frameCount * 3),
      },
    ]),
  );

  const order = [];
  {
    const stack = [modelTop];
    while (stack.length > 0) {
      const node = stack.pop();
      order.push(node);
      for (const child of node.listChildren()) stack.push(child);
    }
  }
  const local = mat4.create();
  const inverseParent = mat4.create();
  const t = vec3.create();
  const r = quat.create();
  const s = vec3.create();
  // The glb local transform of every output node, from the clip's FBX worlds
  const composeLocals = (clipWorlds, write) => {
    const worlds = new Map();
    for (const node of order) {
      const parent = modelParents.get(node);
      const join = matched.get(node);
      const world = mat4.create();
      if (join) {
        mat4.multiply(world, clipWorlds.get(join.clipNode.id), join.offset);
      } else {
        mat4.fromRotationTranslationScale(
          local,
          node.getRotation(),
          node.getTranslation(),
          node.getScale(),
        );
        if (parent) mat4.multiply(world, worlds.get(parent), local);
        else mat4.copy(world, local);
      }
      worlds.set(node, world);
      const target = out.get(node);
      if (!target) continue;
      if (parent) {
        mat4.invert(inverseParent, worlds.get(parent));
        mat4.multiply(local, inverseParent, world);
      } else {
        mat4.copy(local, world);
      }
      mat4.getTranslation(t, local);
      mat4.getScaling(s, local);
      mat4.getRotation(r, local);
      quat.normalize(r, r);
      write(node, target, t, r, s);
    }
  };
  for (let frame = 0; frame < frameCount; frame++) {
    composeLocals(evaluator.worldAt(times[frame], restOverrides), (node, target, t, r, s) => {
      if (frame > 0) {
        // LINEAR interpolation takes the short arc only if consecutive keys share a hemisphere
        const previous = target.rotation.subarray((frame - 1) * 4, frame * 4);
        if (quat.dot(previous, r) < 0) quat.scale(r, r, -1);
      }
      target.translation.set(t, frame * 3);
      target.rotation.set(r, frame * 4);
      target.scale.set(s, frame * 3);
    });
  }

  const animation = modelDoc.createAnimation(name ?? fbxTakeName(clipTree));
  const buffer = modelRoot.listBuffers()[0] ?? modelDoc.createBuffer();
  let channels = 0;
  let keys = 0;
  for (const [node, target] of out) {
    for (const path of ['translation', 'rotation', 'scale']) {
      const stride = path === 'rotation' ? 4 : 3;
      const values = target[path];
      // A scale the clip never moves off the rest value is not worth a channel
      if (path === 'scale') {
        const rest = node.getScale();
        let moves = false;
        for (let i = 0; i < values.length && !moves; i++) {
          if (Math.abs(values[i] - rest[i % 3]) > MAX_SCALE_TOLERANCE) moves = true;
        }
        if (!moves) continue;
      }
      const reduced = reduceKeys(times, values, stride, channelTolerance[path](reachOf(node)));
      const input = modelDoc
        .createAccessor(`${animation.getName()}_${path}_in`)
        .setArray(reduced.times)
        .setType('SCALAR')
        .setBuffer(buffer);
      const output = modelDoc
        .createAccessor(`${animation.getName()}_${path}_out`)
        .setArray(reduced.values)
        .setType(ACCESSOR_TYPE[path])
        .setBuffer(buffer);
      const sampler = modelDoc
        .createAnimationSampler()
        .setInput(input)
        .setOutput(output)
        .setInterpolation('LINEAR');
      const channel = modelDoc
        .createAnimationChannel()
        .setTargetNode(node)
        .setTargetPath(path)
        .setSampler(sampler);
      animation.addSampler(sampler).addChannel(channel);
      channels++;
      keys += reduced.times.length;
    }
  }
  if (humanoid) {
    keys += writeHumanoidExtras(modelDoc, animation, buffer, humanoid.rig, sidecar, times, {
      // The root and goal rotations turn the whole body
      rotation: channelTolerance.rotation(reachOf(bodyRoot)),
    });
  }
  if (facial) {
    keys += writeFacialExtras(modelDoc, animation, buffer, facial);
  }
  // The Animator parameters ride on the humanoid sidecar's grid, or a generic clip's curves file's
  const parameterSource = humanoid
    ? { ...sidecar, times }
    : curves && {
        ...curves,
        times: Float32Array.from(
          { length: curves.frames },
          (_, f) => curves.start + f / curves.sampleRate,
        ),
      };
  if (parameterSource?.parameters.length) {
    keys += writeParameterExtras(modelDoc, animation, buffer, parameterSource);
  }
  const objects = writeObjectExtras(
    modelDoc,
    animation,
    buffer,
    (humanoid ? sidecar : curves)?.objects,
    parameterSource?.times,
    meshTargets,
  );
  keys += objects.keys;
  writeEventExtras(animation, events);
  if (reference) {
    writeReferenceExtras(animation, reference, {
      clipPaths,
      isDriven,
      overrides: restOverrides,
      worldAt: (overrides) => evaluator.worldAt(times[0], overrides),
      composeLocals,
      pathOf: (node) => modelPaths.byNode.get(node),
    });
  }

  return {
    name: animation.getName(),
    duration: times[frameCount - 1],
    fps: grid.fps,
    frames: frameCount,
    humanoid: humanoid !== undefined,
    facial: facial !== undefined,
    driven: matched.size,
    // A humanoid clip moves the body through its muscles even when no channel keys a joint
    drivesBody: humanoid !== undefined || (bodyRoot !== undefined && matched.has(bodyRoot)),
    channels,
    keys,
    unmatched,
    clipTop: clipTop.name,
    notes: objects.notes,
  };
}

/**
 * Ship a clip's additive reference pose (the export's `animator/refposes/<clip>.json`, Unity
 * values) as `extras.HGRP_additiveReference`, in the spaces the clip's own samples are in:
 * `nodes` = [{ node, translation, rotation, scale }], the glb local transform of every node the
 * clip keys, by node path; `muscles` = name -> value and `root` / `motion` = { translation,
 * rotation } of a humanoid clip, normalized as its curves are. A layer that plays the clip
 * additively adds its difference from this pose.
 *
 * The Transform values are prefab locals in Unity space; the FBX nodes are the same frames
 * mirrored in x (humanoid.mjs), so the reference is posed on the clip's FBX hierarchy as local
 * overrides and composed into glb locals exactly as a frame of the clip is.
 */
function writeReferenceExtras(
  animation,
  reference,
  { clipPaths, isDriven, overrides, worldAt, composeLocals, pathOf },
) {
  const byPath = new Map();
  const muscles = {};
  const body = {};
  for (const channel of reference.channels ?? []) {
    if (channel.muscle !== undefined && channel.muscle !== null) {
      const [curve, component] = channel.muscle.split('.');
      if (component && /^(Root|Motion)[TQ]$/.test(curve)) {
        (body[curve] ??= {})[component] = channel.values[0];
      } else if (!component) {
        muscles[channel.muscle] = channel.values[0];
      }
      continue;
    }
    if (!channel.path || !channel.channel) continue;
    const entry = byPath.get(channel.path) ?? {};
    entry[channel.channel] = channel.values;
    byPath.set(channel.path, entry);
  }
  const posed = new Map(overrides);
  for (const [path, { position, rotation, scale }] of byPath) {
    // Only the nodes the clip drives: the others are held at the bind pose its frames are
    // composed against
    const clipNode = clipPaths.get(path);
    if (!clipNode || !isDriven(clipNode) || !position || !rotation) continue;
    const unity = mat4.fromRotationTranslationScale(
      mat4.create(),
      quat.normalize(quat.create(), rotation),
      position,
      scale ?? [1, 1, 1],
    );
    posed.set(clipNode.id, mirrored(unity, unity));
  }
  const nodes = [];
  composeLocals(worldAt(posed), (node, target, t, r, s) => {
    nodes.push({ node: pathOf(node), translation: [...t], rotation: [...r], scale: [...s] });
  });
  const extras = { nodes };
  if (Object.keys(muscles).length > 0) extras.muscles = muscles;
  const pair = (curve) => {
    const t = body[`${curve}T`];
    const q = body[`${curve}Q`];
    return t && q ? { translation: [t.x, t.y, t.z], rotation: [q.x, q.y, q.z, q.w] } : undefined;
  };
  const root = pair('Root');
  const motion = pair('Motion');
  if (root) extras.root = root;
  if (motion) extras.motion = motion;
  animation.setExtras({ ...animation.getExtras(), HGRP_additiveReference: extras });
}

// Muscle values are unit-free (a fraction of the axis' limit, ~90° at 1), the root and goal
// translations normalized metres, so 1e-4 keeps everything well under a tenth of a degree
const HUMANOID_TOLERANCE = 1e-4;

/**
 * Ship the sidecar's body curves in the animation as samplers no channel targets — the
 * muscles (SCALAR), the root, the root motion and the four goals (VEC3 + VEC4, normalized
 * as the clip stores them), the Animator parameters (SCALAR) — and name them from `extras.HGRP_humanoid` by
 * sampler index. Curves the clip does not key are left out: the engine fills them from the
 * character's default pose. Returns the number of keys written.
 */
function writeHumanoidExtras(doc, animation, buffer, rig, sidecar, times, tolerance) {
  let keys = 0;
  const addSampler = (label, values, stride, type, tolerance) => {
    const reduced = reduceKeys(times, values, stride, tolerance);
    const input = doc
      .createAccessor(`${animation.getName()}_${label}_in`)
      .setArray(reduced.times)
      .setType('SCALAR')
      .setBuffer(buffer);
    const output = doc
      .createAccessor(`${animation.getName()}_${label}_out`)
      .setArray(reduced.values)
      .setType(type)
      .setBuffer(buffer);
    const sampler = doc
      .createAnimationSampler()
      .setInput(input)
      .setOutput(output)
      .setInterpolation('LINEAR');
    animation.addSampler(sampler);
    keys += reduced.times.length;
    return animation.listSamplers().indexOf(sampler);
  };
  const column = (source, stride, offset) => {
    const out = new Float32Array(sidecar.frames);
    for (let f = 0; f < sidecar.frames; f++) out[f] = source[f * stride + offset];
    return out;
  };
  const pair = (label, t, q) => ({
    translation: addSampler(`${label}T`, Float32Array.from(t), 3, 'VEC3', HUMANOID_TOLERANCE),
    rotation: addSampler(`${label}Q`, Float32Array.from(q), 4, 'VEC4', tolerance.rotation),
  });
  const extras = {
    avatar: rig.name,
    sampleRate: sidecar.sampleRate,
    settings: sidecar.settings,
    muscles: {},
    goals: {},
  };
  if (sidecar.rootPresent) extras.root = pair('Root', sidecar.rootT, sidecar.rootQ);
  if (sidecar.motionPresent) extras.motion = pair('Motion', sidecar.motionT, sidecar.motionQ);
  for (const goal of Humanoid.HUMANOID_GOALS) {
    if (sidecar.goalPresent[goal]) {
      extras.goals[goal] = pair(goal, sidecar.goals[goal].t, sidecar.goals[goal].q);
    }
  }
  Humanoid.MUSCLES.forEach((name, m) => {
    if (!sidecar.musclePresent[m]) return;
    extras.muscles[name] = addSampler(
      `muscle${m}`,
      column(sidecar.muscles, Humanoid.MUSCLE_COUNT, m),
      1,
      'SCALAR',
      HUMANOID_TOLERANCE,
    );
  });
  animation.setExtras({ ...animation.getExtras(), HGRP_humanoid: extras });
  return keys;
}

// Animator parameters are blend weights and switches (0..1); same tolerance as the muscles
const PARAMETER_TOLERANCE = 1e-4;

/**
 * Ship a clip's Animator float parameters (WeaponHide, Deco<n>Hide, …) as channel-less SCALAR
 * samplers named from the animation's `extras.HGRP_parameters` — a property of every clip, the
 * humanoid and the generic alike. Returns the number of keys written.
 */
function writeParameterExtras(doc, animation, buffer, { parameters, times }) {
  let keys = 0;
  const entries = parameters.map((parameter) => {
    const reduced = reduceKeys(times, parameter.values, 1, PARAMETER_TOLERANCE);
    const label = `${animation.getName()}_param${parameter.hash}`;
    const sampler = doc
      .createAnimationSampler()
      .setInput(
        doc
          .createAccessor(`${label}_in`)
          .setArray(reduced.times)
          .setType('SCALAR')
          .setBuffer(buffer),
      )
      .setOutput(
        doc
          .createAccessor(`${label}_out`)
          .setArray(reduced.values)
          .setType('SCALAR')
          .setBuffer(buffer),
      )
      .setInterpolation('LINEAR');
    animation.addSampler(sampler);
    keys += reduced.times.length;
    const entry = { hash: parameter.hash, sampler: animation.listSamplers().indexOf(sampler) };
    if (parameter.name) entry.name = parameter.name;
    return entry;
  });
  animation.setExtras({ ...animation.getExtras(), HGRP_parameters: entries });
  return keys;
}

/**
 * Ship a clip's AnimationEvents as `extras.HGRP_events`, verbatim but for the fields the engine
 * cannot use (the object reference, the send-message options): the client's handlers are keyed
 * by `functionName` (SetWetIntensity, WeaponVisible, PostAudioEvent, ...) and each reads the one
 * parameter it is written for. Sorted by time, as Unity fires them.
 */
function writeEventExtras(animation, events = []) {
  if (events.length === 0) return;
  const entries = [...events]
    .sort((a, b) => a.time - b.time)
    .map(({ time, functionName, data, floatParameter, intParameter }) => ({
      time,
      functionName,
      stringParameter: data ?? '',
      floatParameter: floatParameter ?? 0,
      intParameter: intParameter ?? 0,
    }));
  animation.setExtras({ ...animation.getExtras(), HGRP_events: entries });
}

// Controller weights are 0..1 blend factors; 1e-4 is far below a visible eyelid step
const FACIAL_TOLERANCE = 1e-4;

/**
 * Ship a face clip's controller curves as channel-less SCALAR samplers named from the
 * animation's `extras.HGRP_facial` (ctrl name -> sampler index), with the flags that say how the
 * clip combines with the emotion pose and the auto-blink. Merged into the animation's extras:
 * a humanoid clip carries both. Returns the number of keys written.
 */
function writeFacialExtras(doc, animation, buffer, facial) {
  let keys = 0;
  const curves = {};
  for (const [ctrl, values] of Object.entries(facial.curves)) {
    const times = new Float32Array(values.length);
    for (let f = 0; f < values.length; f++)
      times[f] = Math.min(f / facial.sampleRate, facial.duration);
    const reduced = reduceKeys(times, values, 1, FACIAL_TOLERANCE);
    const input = doc
      .createAccessor(`${animation.getName()}_face_${ctrl}_in`)
      .setArray(reduced.times)
      .setType('SCALAR')
      .setBuffer(buffer);
    const output = doc
      .createAccessor(`${animation.getName()}_face_${ctrl}_out`)
      .setArray(reduced.values)
      .setType('SCALAR')
      .setBuffer(buffer);
    const sampler = doc
      .createAnimationSampler()
      .setInput(input)
      .setOutput(output)
      .setInterpolation('LINEAR');
    animation.addSampler(sampler);
    curves[ctrl] = animation.listSamplers().indexOf(sampler);
    keys += reduced.times.length;
  }
  animation.setExtras({
    ...animation.getExtras(),
    HGRP_facial: {
      clip: facial.name,
      duration: facial.duration,
      additive: facial.additive,
      override: facial.override,
      pauseAutoBlink: facial.pauseAutoBlink,
      curves,
    },
  });
  return keys;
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
  const doc = await new NodeIO().read(glbPath);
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

/**
 * Ship a clip's object curves (humanoid.mjs readObjectCurves) as channel-less SCALAR samplers:
 * `extras.HGRP_activation` = [{ node, sampler }] — the object is active while the value is
 * above 0.5; one entry per mesh node the Unity object's subtree holds (`meshTargets`,
 * readMeshTargets), since deactivating an object hides everything below it — and
 * `extras.HGRP_blendShapes` = [{ node, target, sampler }] — the weight of morph target `target`
 * of the mesh at `node`, 0..1 (Unity's 0..100 scaled). `node` is a path below the scene root.
 * Returns the keys written and notes on curves nothing in the model answers to.
 */
function writeObjectExtras(doc, animation, buffer, objects, times, meshTargets) {
  const notes = [];
  if (!objects) return { keys: 0, notes };
  if (objects.unbound.length > 0) {
    notes.push(`${objects.unbound.length} object curves bound to nothing on the rig, dropped`);
  }
  const ignored = Object.entries(objects.ignored);
  if (ignored.length > 0) {
    notes.push(`not played: ${ignored.map(([kind, count]) => `${count} ${kind}`).join(', ')}`);
  }
  if (objects.activation.length === 0 && objects.blendShapes.length === 0)
    return { keys: 0, notes };
  if (!meshTargets) throw new Error('object curves need the model mesh targets (readMeshTargets)');
  let keys = 0;
  const addSampler = (label, values, interpolation) => {
    const reduced = reduceKeys(times, values, 1, PARAMETER_TOLERANCE);
    const sampler = doc
      .createAnimationSampler()
      .setInput(
        doc
          .createAccessor(`${label}_in`)
          .setArray(reduced.times)
          .setType('SCALAR')
          .setBuffer(buffer),
      )
      .setOutput(
        doc
          .createAccessor(`${label}_out`)
          .setArray(reduced.values)
          .setType('SCALAR')
          .setBuffer(buffer),
      )
      .setInterpolation(interpolation);
    animation.addSampler(sampler);
    keys += reduced.times.length;
    return animation.listSamplers().indexOf(sampler);
  };
  const activation = [];
  objects.activation.forEach((curve, i) => {
    const below = meshTargets.filter(
      (target) => target.unityPath === curve.path || target.unityPath.startsWith(`${curve.path}/`),
    );
    if (below.length === 0) {
      notes.push(`m_IsActive on ${curve.path}: no mesh below it, dropped`);
      return;
    }
    // A switch holds its value until the next key
    const sampler = addSampler(`${animation.getName()}_active${i}`, curve.values, 'STEP');
    for (const target of below) activation.push({ node: target.node, sampler });
  });
  const blendShapes = [];
  objects.blendShapes.forEach((curve, i) => {
    const target = meshTargets.find((candidate) => candidate.unityPath === curve.path);
    const index = target?.targetNames.indexOf(curve.channel) ?? -1;
    if (!target || index < 0) {
      notes.push(`blendShape.${curve.channel} on ${curve.path}: no such morph target, dropped`);
      return;
    }
    const sampler = addSampler(
      `${animation.getName()}_shape${i}`,
      curve.values.map((value) => value / 100),
      'LINEAR',
    );
    blendShapes.push({ node: target.node, target: index, sampler });
  });
  const extras = { ...animation.getExtras() };
  if (activation.length > 0) extras.HGRP_activation = activation;
  if (blendShapes.length > 0) extras.HGRP_blendShapes = blendShapes;
  animation.setExtras(extras);
  return { keys, notes };
}

/**
 * A clip that moves no bone (manifest `file: null`: its curves.json alone) as a clip glb: the
 * model's skeleton, no channels, and the curves' Animator parameters and object curves on the
 * file's frame grid. Returns the bake report writeClipGlb's caller reads.
 */
export async function writeCurvesClipGlb(
  modelGlbPath,
  outPath,
  { name, curves, meshTargets, events },
) {
  const io = createClipIO();
  const doc = await io.read(modelGlbPath);
  stripToSkeleton(doc);
  const buffer = doc.getRoot().listBuffers()[0] ?? doc.createBuffer();
  const animation = doc.createAnimation(name);
  const times = Float32Array.from(
    { length: curves.frames },
    (_, f) => curves.start + f / curves.sampleRate,
  );
  let keys = 0;
  if (curves.parameters.length > 0) {
    keys += writeParameterExtras(doc, animation, buffer, { parameters: curves.parameters, times });
  }
  const objects = writeObjectExtras(doc, animation, buffer, curves.objects, times, meshTargets);
  keys += objects.keys;
  writeEventExtras(animation, events);
  await writeClip(io, doc, outPath);
  return {
    name,
    duration: times[times.length - 1],
    fps: curves.sampleRate,
    frames: curves.frames,
    humanoid: false,
    facial: false,
    driven: 0,
    drivesBody: false,
    channels: 0,
    keys,
    unmatched: [],
    notes: objects.notes,
    curvesOnly: true,
  };
}

/** Read the model glb, bake the clip FBX onto it, write `outPath`; returns the bake report. */
export async function writeClipGlb(modelGlbPath, bindPose, clipFbxPath, outPath, options) {
  const io = createClipIO();
  const modelDoc = await io.read(modelGlbPath);
  const report = bakeClipOntoModel(modelDoc, clipFbxPath, bindPose, options);
  await writeClip(io, modelDoc, outPath);
  return report;
}
