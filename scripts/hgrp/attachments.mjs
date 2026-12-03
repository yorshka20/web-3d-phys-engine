/**
 * Character Info attachments (the export's `<actor>/attachments/`, README "Attachments"):
 * the weapon and prop prefabs the client mounts on a character, grafted into the character's
 * glb and their own clips merged into the character clips they play with.
 *
 * The client parents each prefab under a socket node with SetParent(socket, false), keeping the
 * prefab root's local transform (`localTransform`), and drives a prop's own Animator with the
 * clip named after the character clip. Both are fixed per character, so the converter does
 * the composition once: the attachment's node tree becomes a subtree of the character glb
 * under its socket, and its clip's channels join the character clip of the same name tail.
 * The engine then poses, skins and animates it as part of the character; which mount a draw
 * belongs to, and the parameter that hides it, ship in `attachments.json`.
 */

import fs from 'node:fs';
import path from 'node:path';
import { NodeIO } from '@gltf-transform/core';
import { mergeDocuments, prune, unpartition } from '@gltf-transform/functions';
import { mat4, quat, vec3 } from 'gl-matrix';
import { glbPathsBelow } from './clip-glb.mjs';
import { createClipIO, readFloats, writeClip } from './clip-io.mjs';

// The uimodel is the Character Info display model — LOD0 only, and the model the artists
// tuned materials and lighting against; its material names match the material set one to
// one. The postmodel adds the LOD chain (its merged `M_actor_lod_*` materials are skipped by
// the preset) and is the only model a few characters ship.
export function findActorFbx(actorDir, actor) {
  for (const kind of ['uimodel', 'postmodel']) {
    const fbx = path.join(actorDir, `${actor}_${kind}.fbx`);
    if (fs.existsSync(fbx)) return { fbx, kind };
  }
  throw new Error(`No ${actor}_uimodel.fbx or ${actor}_postmodel.fbx under ${actorDir}`);
}

// The manifest (schemaVersion 2): the prop mounts with their prefabs, the weapon sockets, and
// the `weapon` block — the character's weapon type, default and signature weapon, which any
// library weapon of that type may replace (null for a character without a CharacterTable row:
// its sockets then hold nothing)
export function readAttachmentManifest(actorDir) {
  const dir = path.join(actorDir, 'attachments');
  const file = path.join(dir, 'manifest.json');
  if (!fs.existsSync(file)) return undefined;
  const manifest = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (manifest.schemaVersion !== 2) {
    throw new Error(`${file}: schemaVersion ${manifest.schemaVersion}, expected 2`);
  }
  const weapon = manifest.weapon ?? null;
  const mounts = (manifest.mounts ?? []).filter((mount) => mount.kind !== 'weapon' || weapon);
  return { dir, mounts, weapon };
}

// The prefab files of a character's prop mounts (a weapon row is a socket only)
export function attachmentFiles(attachments) {
  return [...new Set(attachments.mounts.flatMap((mount) => (mount.file ? [mount.file] : [])))];
}

export function attachmentPresetPaths(attachments) {
  return [...new Set(attachments.mounts.map((mount) => mount.preset).filter(Boolean))].map((file) =>
    path.join(attachments.dir, file),
  );
}

// The mount another one is mounted in (`mountIn` deco / staticWeapon): `mountIndex` is the
// client's decoItemIndex / staticWeaponIndex, 1-based among the mounts of that kind — not an
// index into the manifest's list (lizhiyan's funnels name decos 5-7, which carry the
// `SK_wpn_funnel_0001_01` socket; manifest rows 5-7 are other decos).
export function hostIndexOf(mounts, mount) {
  const hosts = mounts.flatMap((candidate, index) =>
    candidate.kind === mount.mountIn ? [index] : [],
  );
  const host = hosts[mount.mountIndex - 1];
  if (host === undefined) {
    throw new Error(`attachment mount ${mount.name}: no ${mount.mountIn} #${mount.mountIndex}`);
  }
  return host;
}

// A mount whose socket lies in another mount is placed after that mount, so the socket exists
// in the character document when it is grafted.
export function mountOrder(mounts) {
  const order = [];
  const state = new Map();
  const visit = (index) => {
    if (state.get(index) === 'done') return;
    if (state.get(index) === 'visiting') {
      throw new Error(`attachment mount ${mounts[index].name} is mounted in itself`);
    }
    state.set(index, 'visiting');
    const mount = mounts[index];
    if (mount.mountIn !== 'model') visit(hostIndexOf(mounts, mount));
    state.set(index, 'done');
    order.push(index);
  };
  mounts.forEach((_, index) => visit(index));
  return order;
}

// Unity's local TRS in the FBX frame the glb keeps below its scene root: the mirror through the
// YZ plane every Unity transform of these rigs takes (docs/hgrp-clip-format.md §4, route B).
export function unityLocalToFbx({ position, rotation, scale }) {
  const [x, y, z, w] = rotation;
  return mat4.fromRotationTranslationScale(
    mat4.create(),
    quat.fromValues(x, -y, -z, w),
    vec3.fromValues(-position[0], position[1], position[2]),
    vec3.fromValues(...scale),
  );
}

export function localMatrix(node) {
  return mat4.fromRotationTranslationScale(
    mat4.create(),
    node.getRotation(),
    node.getTranslation(),
    node.getScale(),
  );
}

export function maxDifference(a, b) {
  let difference = 0;
  for (let i = 0; i < 16; i++) difference = Math.max(difference, Math.abs(a[i] - b[i]));
  return difference;
}

// node -> path below `top` by the nodes' own names, the way the engine joins clips onto a model
// (gltfAnimations.ts gltfNodePaths); glbPathsBelow's paths drop Blender's `.001` suffixes to
// match the FBX's, which is what a bind pose is keyed by.
export function namePathsBelow(top) {
  const byNode = new Map();
  const visit = (node, prefix) => {
    for (const child of node.listChildren()) {
      const nodePath = prefix ? `${prefix}/${child.getName()}` : child.getName();
      byNode.set(child, nodePath);
      visit(child, nodePath);
    }
  };
  visit(top, '');
  return { byNode, byPath: new Map([...byNode].map(([node, p]) => [p, node])) };
}

export function sceneTop(doc, label) {
  const root = doc.getRoot();
  const tops = (root.getDefaultScene() ?? root.listScenes()[0])?.listChildren() ?? [];
  if (tops.length !== 1) throw new Error(`${label}: expected one scene root, found ${tops.length}`);
  return tops[0];
}

// attachments.json read back into graftAttachments' rows, in manifest order: what
// convertAttachmentClips indexes by manifest position and writes out again
export function layoutRows(attachments, written) {
  const grafted = [...written.mounts];
  const sockets = [...(written.weapon?.sockets ?? [])];
  return attachments.mounts.map((mount) => {
    if (mount.kind !== 'weapon') return grafted.shift();
    const { path: socketPath, socket } = sockets.shift();
    return { kind: mount.kind, socketPath, socket, hideCurve: written.weapon.hideCurve };
  });
}

// The fixed change from a node's FBX frame to its glb frame — Blender re-orients bones and
// some plain nodes on export — measured from a bind pose (clip-glb.mjs readBindPose): the
// child placed in the FBX frame of the socket is placed under the glb node through its inverse.
export function socketFrame(bindPose, socketPath) {
  const bind = bindPose.byPath.get(socketPath);
  const rest = bindPose.glbRestByPath.get(socketPath);
  if (!bind || !rest) throw new Error(`socket ${socketPath} has no bind pose`);
  return mat4.multiply(mat4.create(), mat4.invert(mat4.create(), bind), rest);
}

// The same frame change for a glb's scene root: its FBX transform (the prefab root's) against
// its glb local, which carries Blender's axis conversion on top.
export function rootFrame(bindPose, top) {
  return mat4.multiply(
    mat4.create(),
    mat4.invert(mat4.create(), bindPose.rootWorld),
    localMatrix(top),
  );
}

// The path of the node named `name` below `top`, outside the given subtrees; exactly one.
function uniquePathOf(top, name, label) {
  const { byNode } = glbPathsBelow(top);
  const paths = [...byNode.values()].filter((p) => p.split('/').pop() === name);
  if (paths.length !== 1) {
    throw new Error(`${label}: socket ${name} found ${paths.length} times`);
  }
  return paths[0];
}

/**
 * Graft every fixed mount (staticWeapon, deco) into the character glb at `glbPath`, in place,
 * and place every weapon socket. `bindPose` is readBindPose() of the character before
 * grafting; `prepared` maps each attachment file to its converted glb and bind pose. Returns
 * the layout, one row per manifest mount: a grafted mount's node path below the scene root,
 * or a weapon's socket — the node path and the transform from that node to the prefab root,
 * where the engine mounts whichever weapon of the type the user picks (writeWeaponModel's glb
 * has its origin at the prefab root) — plus what the runtime needs to show and hide it.
 */
export async function graftAttachments(glbPath, bindPose, attachments, prepared, log) {
  const io = new NodeIO();
  const doc = await io.read(glbPath);
  const mainScene = doc.getRoot().getDefaultScene() ?? doc.getRoot().listScenes()[0];
  const top = sceneTop(doc, glbPath);
  const { mounts } = attachments;
  const placed = [];
  const usedNames = new Set();

  for (const index of mountOrder(mounts)) {
    const mount = mounts[index];
    const isWeapon = mount.kind === 'weapon';
    const label = mount.name ?? `weapon socket ${mount.socket}`;
    const attachment = isWeapon ? undefined : prepared.get(mount.file);
    const attDoc = attachment && (await io.read(attachment.glbPath));
    const attTop = attDoc && sceneTop(attDoc, attachment.glbPath);

    // The prefab root's own transform is localTransform (the README: SetParent keeps it), and
    // its FBX root carries it. A mismatch means the FBX and the manifest disagree about where
    // the prefab sits; the manifest's, what the client applies, is used. A weapon socket has
    // none: the weapon's own (identity for every library weapon) is in its model
    // (writeWeaponModel), and the socket carries the row's weaponScale.
    const local = isWeapon ? mat4.create() : unityLocalToFbx(mount.localTransform);
    const scale = mount.scale ?? 1;
    mat4.scale(local, local, [scale, scale, scale]);
    if (
      attachment &&
      maxDifference(attachment.bindPose.rootWorld, unityLocalToFbx(mount.localTransform)) > 1e-4
    ) {
      log.warn(
        `[attach] ${mount.name}: the prefab root of ${mount.file} is not the manifest's ` +
          `localTransform; the manifest's is used`,
      );
    }

    let parent;
    let parentPath;
    let frame;
    if (mount.mountIn === 'model') {
      if (mount.socket === null) {
        // The model root: the scene root, standing for the FBX root
        parent = top;
        parentPath = '';
        frame = rootFrame(bindPose, top);
      } else {
        parentPath = uniquePathOf(top, mount.socket, label);
        parent = glbPathsBelow(top).byPath.get(parentPath);
        frame = socketFrame(bindPose, parentPath);
      }
    } else {
      const hostIndex = hostIndexOf(mounts, mount);
      const owner = placed[hostIndex];
      if (!owner.node) throw new Error(`${label}: mounted in a weapon, which is not grafted`);
      const ownerAttachment = prepared.get(mounts[hostIndex].file);
      const ownerDoc = await io.read(ownerAttachment.glbPath);
      const inOwner = uniquePathOf(
        sceneTop(ownerDoc, ownerAttachment.glbPath),
        mount.socket,
        label,
      );
      parentPath = `${owner.path}/${inOwner}`;
      parent = glbPathsBelow(owner.node).byPath.get(inOwner);
      frame = socketFrame(ownerAttachment.bindPose, inOwner);
    }
    if (!parent) throw new Error(`${label}: socket node ${parentPath} not in the glb`);

    // The prefab's scene root is re-framed like any node (Blender parks its Z-up -> Y-up
    // conversion there), and what hangs below it is laid out in that glb frame: placed in the
    // socket's FBX frame at localTransform, the root takes its own frame change on top.
    const socket = mat4.multiply(mat4.create(), mat4.invert(mat4.create(), frame), local);
    if (isWeapon) {
      placed[index] = { socketPath: parentPath, socket };
      log.log(`[attach] weapon socket -> ${parentPath}`);
      continue;
    }
    const graft = mat4.multiply(mat4.create(), socket, rootFrame(attachment.bindPose, attTop));
    const map = mergeDocuments(doc, attDoc);
    const node = map.get(attTop);
    for (const scene of doc.getRoot().listScenes()) {
      if (scene !== mainScene) scene.dispose();
    }
    let name = mount.name;
    for (let n = 2; usedNames.has(name); n++) name = `${mount.name}_${n}`;
    usedNames.add(name);
    node.setName(name);
    node.setTranslation([...mat4.getTranslation(vec3.create(), graft)]);
    node.setRotation([...quat.normalize(quat.create(), mat4.getRotation(quat.create(), graft))]);
    node.setScale([...mat4.getScaling(vec3.create(), graft)]);
    parent.addChild(node);

    placed[index] = { path: namePathsBelow(top).byNode.get(node), node };
    log.log(`[attach] ${mount.name} (${mount.kind}) -> ${placed[index].path}`);
  }

  // Each merged document brought its own buffer; a glb holds one
  await doc.transform(unpartition());
  await io.write(glbPath, doc);

  return mounts.map((mount, index) => ({
    name: mount.name,
    kind: mount.kind,
    ...(mount.kind === 'weapon'
      ? { socketPath: placed[index].socketPath, socket: [...placed[index].socket] }
      : { path: placed[index].path }),
    hideCurve: mount.visibility?.hideCurve ?? null,
    file: mount.file,
    clips: mount.clips ?? null,
  }));
}

/**
 * Pose a converted prefab glb, in place, the way Unity shows the prefab when nothing animates
 * it: every node at its FBX node default. Blender builds a joint's rest from its skin cluster's
 * bind, which a prefab's own Transform need not match — Unity skins with the bone's current
 * transform x bindpose, so a bone whose default differs from its bind (aglina's staff, Root_M a
 * quarter turn about x off its bind) is drawn turned by that difference. A character's bones
 * are always driven by its clips; a prop's are only while one of its clips plays, so its rest
 * is what shows the rest of the time. Each node takes the glb world `default x frame`, frame
 * being `bind^-1 x glb rest` from `bindPose` (readBindPose of the glb before this change, kept
 * as the prefab's frames); the inverse bind matrices stay the bind's. A node whose default is
 * its bind keeps its transform untouched. Returns the names of the nodes moved.
 */
export async function poseAtPrefabDefaults(glbPath, bindPose) {
  const io = new NodeIO();
  const doc = await io.read(glbPath);
  const top = sceneTop(doc, glbPath);
  const { byNode } = glbPathsBelow(top);
  const moved = [];
  const visit = (node, parentWorld) => {
    for (const child of node.listChildren()) {
      const nodePath = byNode.get(child);
      const bind = bindPose.byPath.get(nodePath);
      const rest = bindPose.glbRestByPath.get(nodePath);
      const prefab = bindPose.restByPath.get(nodePath);
      let world = mat4.multiply(mat4.create(), parentWorld, localMatrix(child));
      if (bind && rest && prefab && maxDifference(bind, prefab) > 1e-5) {
        const frame = mat4.multiply(mat4.create(), mat4.invert(mat4.create(), bind), rest);
        world = mat4.multiply(mat4.create(), prefab, frame);
        const local = mat4.multiply(mat4.create(), mat4.invert(mat4.create(), parentWorld), world);
        child.setTranslation([...mat4.getTranslation(vec3.create(), local)]);
        child.setRotation([
          ...quat.normalize(quat.create(), mat4.getRotation(quat.create(), local)),
        ]);
        child.setScale([...mat4.getScaling(vec3.create(), local)]);
        moved.push(child.getName());
      }
      visit(child, world);
    }
  };
  visit(top, localMatrix(top));
  if (moved.length > 0) await io.write(glbPath, doc);
  return moved;
}

/**
 * A weapon prefab as a model of its own, written to `outPath`: the converted glb with its
 * scene root re-framed the way graftAttachments re-frames a grafted prefab's, behind the
 * prefab's `localTransform` (Unity's values), so the model's origin is the socket a weapon
 * socket transform (graftAttachments' weapon rows) places.
 */
export async function writeWeaponModel(attachment, localTransform, outPath) {
  const io = new NodeIO();
  const doc = await io.read(attachment.glbPath);
  const top = sceneTop(doc, attachment.glbPath);
  const frame = mat4.multiply(
    mat4.create(),
    unityLocalToFbx(localTransform),
    rootFrame(attachment.bindPose, top),
  );
  top.setTranslation([...mat4.getTranslation(vec3.create(), frame)]);
  top.setRotation([...quat.normalize(quat.create(), mat4.getRotation(quat.create(), frame))]);
  top.setScale([...mat4.getScaling(vec3.create(), frame)]);
  await io.write(outPath, doc);
}

/**
 * The clips of an attachment prefab: the `ok` rows of its clips/manifest.json. A clip whose
 * every curve holds one key while it runs for seconds is a hold pose, not a lost animation —
 * the client's data is constant over the whole clip (the export decodes it sample by sample):
 * the prop is kept put away (scaled to 0.01 or 0, usually moved 2 m off: laevat's ice cream
 * through `ui_relax_sp_02`) or held in one place for the state the character plays. It is
 * baked and played like any other, or the prop would keep the last pose of the clip before.
 * Such a clip is marked `hold`: it shows where the prop sits in the one state it is paired
 * with, nothing about where it rests between performances (convert.mjs restPosed).
 */
export function readAttachmentClips(attachments, mount) {
  if (!mount.clips) return { animator: undefined, clips: [] };
  const dir = path.join(attachments.dir, mount.clips);
  const manifestPath = path.join(dir, 'manifest.json');
  if (!fs.existsSync(manifestPath)) return { animator: undefined, clips: [] };
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  const clips = [];
  for (const row of manifest.clips ?? []) {
    if (row.status !== 'ok' || !row.file) continue;
    clips.push({
      name: row.name,
      hold: Math.round(row.stopTime * row.sampleRate) > 1 && row.keys <= row.tracks * 3,
      fbx: path.join(dir, row.file),
      curves: row.curvesFile ? path.join(dir, row.curvesFile) : undefined,
      animator: manifest.animator,
    });
  }
  return { animator: manifest.animator, clips };
}

// A character clip's name is `A_actor_<actor>_<tail>`; the tail names the state it plays in
const CHARACTER_CLIP = /^A_actor_[^_]+_(.+)$/;

/**
 * The character clip an attachment clip plays with: its name ends with the character clip's
 * tail (`A_item_widget_laevat_ui_relax_sp_02` with `A_actor_laevat_ui_relax_sp_02`); of
 * several tails that fit (`relax_loop` and `ui_relax_loop`), the longest.
 */
export function pairAttachmentClips(characterClipNames, attachmentClipNames) {
  const tails = characterClipNames.flatMap((name) => {
    const tail = CHARACTER_CLIP.exec(name)?.[1];
    return tail ? [{ name, tail }] : [];
  });
  const pairs = new Map();
  const bestFor = (clipName) => {
    let best;
    for (const { name, tail } of tails) {
      if (clipName.endsWith(`_${tail}`) && (!best || tail.length > best.tail.length)) {
        best = { name, tail };
      }
    }
    return best;
  };
  for (const clip of attachmentClipNames) {
    // A prop clip may carry an index its character clip lacks (ardelia's sheep plays
    // `..._ui_overview_to_upgrade_01` with `A_actor_ardelia_ui_overview_to_upgrade`)
    const best = bestFor(clip) ?? bestFor(clip.replace(/_\d+$/, ''));
    if (best) pairs.set(clip, best.name);
  }
  return pairs;
}

/**
 * Merge a baked attachment clip's channels into the character clip glb it plays with: each
 * channel retargeted from the attachment's node path to the grafted copy under `mountPath`
 * (the node and its missing ancestors added from the grafted model at `modelGlbPath`),
 * keys past the character clip's end dropped (the two clips share one timeline; the character
 * clip's length is the one the engine plays). Returns the number of channels merged.
 */
export async function mergeAttachmentClip(
  characterClipPath,
  attachmentClipPath,
  mountPath,
  duration,
  modelGlbPath,
) {
  const io = createClipIO();
  const doc = await io.read(characterClipPath);
  const attDoc = await io.read(attachmentClipPath);
  const animation = doc.getRoot().listAnimations()[0];
  const attAnimation = attDoc.getRoot().listAnimations()[0];
  if (!animation || !attAnimation) return 0;
  const clipTop = sceneTop(doc, characterClipPath);
  const targets = namePathsBelow(clipTop).byPath;
  const model = await io.read(modelGlbPath);
  const modelPaths = namePathsBelow(sceneTop(model, modelGlbPath)).byPath;
  const sources = namePathsBelow(sceneTop(attDoc, attachmentClipPath)).byNode;
  const buffer = doc.getRoot().listBuffers()[0];
  const end = duration + 1e-4;

  let merged = 0;
  for (const channel of attAnimation.listChannels()) {
    const sourcePath = sources.get(channel.getTargetNode());
    if (!sourcePath) throw new Error(`${path.basename(attachmentClipPath)}: channel off the tree`);
    const target = ensureClipNode(clipTop, targets, modelPaths, `${mountPath}/${sourcePath}`, doc);
    const sampler = channel.getSampler();
    const times = readFloats(sampler.getInput());
    const values = readFloats(sampler.getOutput());
    const stride = sampler.getOutput().getElementSize();
    let count = times.length;
    while (count > 1 && times[count - 1] > end) count--;
    const input = doc
      .createAccessor()
      .setType('SCALAR')
      .setArray(times.slice(0, count))
      .setBuffer(buffer);
    const output = doc
      .createAccessor()
      .setType(sampler.getOutput().getType())
      .setArray(values.slice(0, count * stride))
      .setBuffer(buffer);
    const copy = doc
      .createAnimationSampler()
      .setInput(input)
      .setOutput(output)
      .setInterpolation(sampler.getInterpolation());
    animation.addSampler(copy);
    animation.addChannel(
      doc
        .createAnimationChannel()
        .setTargetNode(target)
        .setTargetPath(channel.getTargetPath())
        .setSampler(copy),
    );
    merged++;
  }
  await writeClip(io, doc, characterClipPath);
  return merged;
}

/**
 * Whether a baked prop clip starts or ends on the prefab's rest pose: every node below the
 * prefab root within `tolerance` metres of its rest position (relative to the root) at the first
 * or the last key. A prop none of whose clips does so has a rest pose the game never shows — a
 * sheep standing at the character's feet, an ice cream at full size on the floor — and is drawn
 * only while a clip animating it plays; one whose clips settle on it is carried at rest.
 */
export async function clipEndsAtRest(clipPath, tolerance = 0.01) {
  const doc = await createClipIO().read(clipPath);
  const animation = doc.getRoot().listAnimations()[0];
  if (!animation) return false;
  const top = sceneTop(doc, clipPath);
  const keyed = new Map();
  for (const channel of animation.listChannels()) {
    const output = readFloats(channel.getSampler().getOutput());
    const size = channel.getTargetPath() === 'rotation' ? 4 : 3;
    const values = keyed.get(channel.getTargetNode()) ?? {};
    values[channel.getTargetPath()] = [output.slice(0, size), output.slice(output.length - size)];
    keyed.set(channel.getTargetNode(), values);
  }
  // Positions relative to `top` of every node below it: at rest, or at the clip's first / last key
  const positions = (key) => {
    const out = [];
    const visit = (node, parentWorld) => {
      for (const child of node.listChildren()) {
        const values = key === undefined ? {} : (keyed.get(child) ?? {});
        const world = mat4.multiply(
          mat4.create(),
          parentWorld,
          mat4.fromRotationTranslationScale(
            mat4.create(),
            values.rotation?.[key] ?? child.getRotation(),
            values.translation?.[key] ?? child.getTranslation(),
            values.scale?.[key] ?? child.getScale(),
          ),
        );
        out.push(mat4.getTranslation(vec3.create(), world));
        visit(child, world);
      }
    };
    visit(top, mat4.create());
    return out;
  };
  const rest = positions(undefined);
  return [0, 1].some((key) =>
    positions(key).every((position, i) => vec3.distance(position, rest[i]) <= tolerance),
  );
}

/**
 * The character's skeleton without its mounts, written to `outPath`: what the character's clips
 * are baked on. A clip carries its model's node hierarchy, so baking on the grafted model would
 * put every mount's nodes into every clip — and rewrite every clip file whenever a mount
 * changes, which a deployment then re-uploads whole. Only the clips a prop animates carry its
 * nodes (mergeAttachmentClip adds them); the rest stay byte-identical to a mount-free bake.
 */
export async function writeSkeletonModel(glbPath, mountPaths, outPath) {
  const io = new NodeIO();
  const doc = await io.read(glbPath);
  const { byPath } = namePathsBelow(sceneTop(doc, glbPath));
  for (const mountPath of mountPaths) {
    const root = byPath.get(mountPath);
    if (!root) throw new Error(`${glbPath}: no mount node ${mountPath}`);
    const stack = [root];
    while (stack.length > 0) {
      const node = stack.pop();
      stack.push(...node.listChildren());
      node.dispose();
    }
  }
  // Leaves stay: empty nodes (Head_Local, the weapon sockets) are skeleton a clip may drive
  await doc.transform(prune({ keepLeaves: true }));
  await io.write(outPath, doc);
}

// The node at `nodePath` in a clip document, created along with any missing ancestor from the
// model's node of the same path (name and rest TRS) — a mount's nodes are not in a clip baked
// on the mount-free skeleton.
function ensureClipNode(clipTop, clipPaths, modelPaths, nodePath, doc) {
  const existing = clipPaths.get(nodePath);
  if (existing) return existing;
  const cut = nodePath.lastIndexOf('/');
  const parent =
    cut < 0 ? clipTop : ensureClipNode(clipTop, clipPaths, modelPaths, nodePath.slice(0, cut), doc);
  const source = modelPaths.get(nodePath);
  if (!source) throw new Error(`the model has no node ${nodePath}`);
  const node = doc
    .createNode(source.getName())
    .setTranslation(source.getTranslation())
    .setRotation(source.getRotation())
    .setScale(source.getScale());
  parent.addChild(node);
  clipPaths.set(nodePath, node);
  return node;
}
