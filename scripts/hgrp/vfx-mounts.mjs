/**
 * Where a character's effects mount (vfx.mjs cookTriggers).
 *
 * A trigger names a Unity transform — its `mountPoint`, or the Animator's own object when that
 * is empty — of the character, or of a prop grafted into the character whose own Animator
 * (`<prefab>_controller`) fires it. The engine carries the effect on a glb node, and a glb
 * node's axes are not always its FBX node's: Blender re-orients a node that is no skinned joint
 * (`wep_R` comes out turned 90° about x) and the scene root stands for the prefab root behind
 * its own transform. The effect is cooked in the FBX frame of whatever it hangs under (vfx.mjs
 * mirrors Unity the way unityLocalToFbx does) and Unity parents it there at identity, so under
 * the glb node it sits at the inverse of that node's frame change `fbxBind⁻¹ · glbRest` — the
 * change graftAttachments mounts a prop through and lighting.binding.json ships.
 *
 * A character node's change comes from the character's bind pose (readBindPose). A grafted
 * prop has no glb of its own after the conversion — only its copy inside the character glb —
 * so its changes are recovered from that copy: the prefab step posed every prop node at
 * `prefabDefault · frame` (poseAtPrefabDefaults) below a scene root whose local the graft
 * replaced by `socket · rootFrame`, both known here, which gives
 * `frame = prefabDefault⁻¹ · topLocal · below` with `topLocal = rootWorld · socket⁻¹ · graft`.
 * A skinned joint's change is the identity by construction (the converter makes the glb rest
 * its bind), which checks the recovery on every prop.
 */

import fs from 'node:fs';
import path from 'node:path';
import { NodeIO } from '@gltf-transform/core';
import { mat4 } from 'gl-matrix';
import {
  findActorFbx,
  hostIndexOf,
  layoutRows,
  localMatrix,
  maxDifference,
  mountOrder,
  namePathsBelow,
  readAttachmentManifest,
  rootFrame,
  sceneTop,
  socketFrame,
  unityLocalToFbx,
} from './attachments.mjs';
import { glbPathsBelow, readBindPose } from './clip-glb.mjs';
import { fbxHierarchy, fbxPathsBelow, fbxRestWorlds } from './fbx-anim.mjs';
import { fbxClusterBinds, readFbx } from './fbx-read.mjs';

const IDENTITY = mat4.create();
// How far a recovered skinned-joint frame may stray from the identity (readBindPose's own
// cluster-matching tolerance)
const SKINNED_FRAME_TOLERANCE = 1e-3;

/**
 * A grafted prop's frame changes by FBX path below its root ('' = the root itself), recovered
 * from its grafted copy. `defaults` is the prefab's FBX node-default world per path ('' = the
 * root), `below` the grafted copy's node worlds relative to the graft node per path, `socket`
 * the transform graftAttachments placed the prefab root at in its socket's glb frame, `graft`
 * the graft node's local. Returns the changes and how far the `skinned` paths' changes stray
 * from the identity.
 */
export function recoverPropFrames({ defaults, below, socket, graft, skinned = [] }) {
  const rootWorld = defaults.get('');
  if (!rootWorld) throw new Error('the prefab defaults have no root');
  const topLocal = mat4.multiply(
    mat4.create(),
    mat4.multiply(mat4.create(), rootWorld, mat4.invert(mat4.create(), socket)),
    graft,
  );
  const frames = new Map();
  for (const [nodePath, prefab] of defaults) {
    const world = below.get(nodePath);
    if (!world) continue;
    const frame = mat4.multiply(mat4.create(), mat4.invert(mat4.create(), prefab), topLocal);
    frames.set(nodePath, mat4.multiply(frame, frame, world));
  }
  let worstSkinned = 0;
  for (const nodePath of skinned) {
    const frame = frames.get(nodePath);
    if (frame) worstSkinned = Math.max(worstSkinned, maxDifference(frame, IDENTITY));
  }
  return { frames, worstSkinned };
}

/** Where an effect mounted at a node with frame change `frame` sits under its glb node. */
export function effectSocket(frame) {
  return [...mat4.invert(mat4.create(), frame)];
}

// Node worlds relative to `top` by plain name path ('' = top), with each node's raw glb path
// below the scene root (`base` prefixed): the engine resolves nodes by raw names
// (gltfNodePaths) while FBX paths match the plain ones (Blender's `.001` suffixes dropped).
function nodesBelow(top, base) {
  const plain = glbPathsBelow(top).byNode;
  const raw = namePathsBelow(top).byNode;
  const nodes = new Map([['', { world: mat4.create(), node: base }]]);
  const visit = (node, world) => {
    for (const child of node.listChildren()) {
      const childWorld = mat4.multiply(mat4.create(), world, localMatrix(child));
      const nodePath = plain.get(child);
      if (!nodes.has(nodePath)) {
        const rawPath = raw.get(child);
        nodes.set(nodePath, { world: childWorld, node: base ? `${base}/${rawPath}` : rawPath });
      }
      visit(child, childWorld);
    }
  };
  visit(top, mat4.create());
  return nodes;
}

function uniquePath(paths, name, label) {
  const found = paths.filter((nodePath) => nodePath.split('/').pop() === name);
  if (found.length !== 1) throw new Error(`${label}: node ${name} found ${found.length} times`);
  return found[0];
}

// A grafted prop's FBX, read once: its node defaults and skinned joints by path ('' = root)
function readPrefab(fbxPath) {
  const tree = readFbx(fbxPath);
  const hierarchy = fbxHierarchy(tree);
  if (hierarchy.roots.length !== 1) {
    throw new Error(`${fbxPath}: expected one root node, found ${hierarchy.roots.length}`);
  }
  const root = hierarchy.roots[0];
  const worlds = fbxRestWorlds(hierarchy);
  const byPath = new Map([['', root], ...fbxPathsBelow(root)]);
  const clusters = fbxClusterBinds(tree);
  const defaults = new Map();
  const skinned = [];
  for (const [nodePath, node] of byPath) {
    defaults.set(nodePath, worlds.get(node.id));
    if (clusters.has(node.id)) skinned.push(nodePath);
  }
  return { defaults, skinned };
}

/**
 * The mount resolver of one converted character: `place(controller, mountPoint)` lists where
 * an effect fired by that Animator controller at that mount point is carried — one row per
 * instance of the Animator's object — as `{ animator, node, socket, animatorScale }`: the
 * grafted mount's name (null for the character's own Animator), the raw glb node path below the
 * scene root ('' = the scene root), the column-major transform from that node to the effect
 * root and the Animator object's local scale (a stationary effect's scale). Throws
 * when the controller or the mount point is not in the model. `warnings` lists props whose
 * recovered frames failed the skinned-joint check, as `{ animator, message }`.
 */
export async function readVfxMounts({ actorDir, actor, glbPath, layoutPath }) {
  const { fbx } = findActorFbx(actorDir, actor);
  const bindPose = await readBindPose(fbx, glbPath);
  const doc = await new NodeIO().read(glbPath);
  const top = sceneTop(doc, glbPath);
  const nodes = nodesBelow(top, '');
  const warnings = [];

  const characterPaths = [...bindPose.byPath.keys()];
  const character = {
    animator: null,
    // The character root's local scale: the model space is its frame
    scale: [1, 1, 1],
    paths: characterPaths,
    node: (nodePath) => nodes.get(nodePath)?.node,
    frame: (nodePath) =>
      nodePath === '' ? rootFrame(bindPose, top) : socketFrame(bindPose, nodePath),
  };

  // Every grafted prop by prefab name (several mounts may graft one prefab), and by kind in
  // manifest order (a display config's decoItemIndex / staticWeaponIndex, 1-based)
  const props = new Map();
  const byKind = new Map();
  const attachments = readAttachmentManifest(actorDir);
  if (attachments && fs.existsSync(layoutPath)) {
    const layout = layoutRows(attachments, JSON.parse(fs.readFileSync(layoutPath, 'utf8')));
    const placed = [];
    for (const index of mountOrder(attachments.mounts)) {
      const mount = attachments.mounts[index];
      if (mount.kind === 'weapon') continue;
      const label = `${actor} mount ${mount.name}`;
      let hostFrame;
      if (mount.mountIn === 'model') {
        hostFrame =
          mount.socket === null
            ? rootFrame(bindPose, top)
            : socketFrame(bindPose, uniquePath(characterPaths, mount.socket, label));
      } else {
        const owner = placed[hostIndexOf(attachments.mounts, mount)];
        if (!owner) throw new Error(`${label}: mounted in a mount that is not grafted`);
        hostFrame = owner.frame(uniquePath(owner.paths, mount.socket, label));
      }
      // graftAttachments' placement of the prefab root in its socket's glb frame
      const local = unityLocalToFbx(mount.localTransform);
      const scale = mount.scale ?? 1;
      mat4.scale(local, local, [scale, scale, scale]);
      const socket = mat4.multiply(mat4.create(), mat4.invert(mat4.create(), hostFrame), local);

      const base = layout[index].path;
      const graftNode = namePathsBelow(top).byPath.get(base);
      if (!graftNode) throw new Error(`${label}: no node ${base} in ${glbPath}`);
      const prefab = readPrefab(path.join(attachments.dir, mount.file));
      const below = nodesBelow(graftNode, base);
      const { frames, worstSkinned } = recoverPropFrames({
        defaults: prefab.defaults,
        below: new Map([...below].map(([nodePath, { world }]) => [nodePath, world])),
        socket,
        graft: localMatrix(graftNode),
        skinned: prefab.skinned,
      });
      if (worstSkinned > SKINNED_FRAME_TOLERANCE) {
        warnings.push({
          animator: layout[index].name,
          message: `${label}: a skinned joint's recovered frame is ${worstSkinned.toFixed(4)} off the identity`,
        });
      }
      const entry = {
        animator: layout[index].name,
        scale: mount.localTransform.scale.map((axis) => axis * scale),
        paths: [...frames.keys()].filter((nodePath) => nodePath !== ''),
        node: (nodePath) => below.get(nodePath)?.node,
        frame: (nodePath) => {
          const frame = frames.get(nodePath);
          if (!frame) throw new Error(`${label}: no frame for ${nodePath}`);
          return frame;
        },
      };
      placed[index] = entry;
      const prefabName = path.basename(mount.file, path.extname(mount.file));
      props.set(prefabName, [...(props.get(prefabName) ?? []), entry]);
    }
    attachments.mounts.forEach((mount, index) => {
      if (mount.kind === 'weapon') return;
      byKind.set(mount.kind, [...(byKind.get(mount.kind) ?? []), placed[index]]);
    });
  }

  // The character's controller is named after its prefab (`chr_0016_laevat_controller` for
  // the root `chr_0016_laevat_uimodel`), a prop's after the prop's
  const characterController = `${bindPose.rootName.replace(/_(?:uimodel|postmodel)$/, '')}_controller`;
  const place = (controller, mountPoint) => {
    const owners =
      controller === characterController
        ? [character]
        : props.get(controller.replace(/_controller$/, ''));
    if (!owners) throw new Error(`${actor}: controller ${controller} drives no grafted prop`);
    return owners.map((owner) => {
      const nodePath =
        mountPoint === null ? '' : uniquePath(owner.paths, mountPoint, `${actor} ${controller}`);
      const node = owner.node(nodePath);
      if (node === undefined) throw new Error(`${actor}: ${nodePath} is not in the glb`);
      return {
        animator: owner.animator,
        node,
        socket: effectSocket(owner.frame(nodePath)),
        animatorScale: owner.scale,
      };
    });
  };
  // A display config effect (CharUIModelMono._FindEffectMountPoint): the mount point is
  // searched recursively below the character's object (mountType 0), the decoItemIndex-th deco
  // (1) or the staticWeaponIndex-th static weapon (2); an empty one is that object itself. The
  // character's object holds the props mounted in it too (typhoea's funnel point is in her
  // bow); the engine's native search order is not in the client code, so a name the character
  // itself has (pograni's wep_R, which her props repeat) is taken as the character's.
  const placeDisplay = ({ mountType, decoItemIndex, staticWeaponIndex, mountPoint }) => {
    const kinds = { 1: ['deco', decoItemIndex], 2: ['staticWeapon', staticWeaponIndex] };
    let tiers = [[character], [...props.values()].flat()];
    if (mountType !== 0) {
      const [kind, number] = kinds[mountType] ?? [];
      if (!kind) throw new Error(`${actor}: display effect mountType ${mountType}`);
      const owner = byKind.get(kind)?.[number - 1];
      if (!owner) throw new Error(`${actor}: no grafted ${kind} #${number}`);
      tiers = [[owner]];
    }
    let owner = tiers[0][0];
    let nodePath = '';
    if (mountPoint) {
      const tier = tiers
        .map((owners) =>
          owners.flatMap((candidate) =>
            candidate.paths
              .filter((candidatePath) => candidatePath.split('/').pop() === mountPoint)
              .map((candidatePath) => ({ candidate, candidatePath })),
          ),
        )
        .find((found) => found.length > 0);
      if (tier?.length !== 1) {
        throw new Error(`${actor} display: node ${mountPoint} found ${tier?.length ?? 0} times`);
      }
      owner = tier[0].candidate;
      nodePath = tier[0].candidatePath;
    }
    const node = owner.node(nodePath);
    if (node === undefined) throw new Error(`${actor}: ${nodePath} is not in the glb`);
    return { animator: owner.animator, node, socket: effectSocket(owner.frame(nodePath)) };
  };
  return { place, placeDisplay, characterController, warnings };
}
