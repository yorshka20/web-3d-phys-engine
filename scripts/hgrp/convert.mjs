/**
 * HGRP asset conversion driver (Stage A1).
 *
 * Batch-converts a character rip into engine-consumable assets:
 *   node scripts/hgrp/convert.mjs --src <rip-root> [--chars ardelia[,laevat,...]]
 *
 * The rip root is the `out/` folder the extraction tool writes, one folder per character id,
 * in the shape the delivery standard fixes (kb design/hgrp-assets/asset-contract.md):
 *   <rip-root>/<actor>/<actor>_uimodel.fbx      the Character Info display model (LOD0 only,
 *                                                materials 1:1 with the material set)
 *   <rip-root>/<actor>/<actor>_postmodel.fbx    instead, for the few characters the client
 *                                                has no uimodel for (carries its LOD chain)
 *   <rip-root>/<actor>/avatar.json              the Unity Avatar, for a character with
 *                                                humanoid clips
 *   <rip-root>/<actor>/preset.json              the material set in the engine's schema — the
 *                                                material ground truth, copied through
 *   <rip-root>/<actor>/textures/*.png           every texture the materials reference
 *   <rip-root>/<actor>/raw/materials_<model>/   the Unity material JSONs (AssetRipper shape),
 *                                                for reference — read only for what the export
 *                                                does not write yet (texture tiling, see
 *                                                material-preset.mjs)
 *   <rip-root>/<actor>/lighting.json            the Character Info light rig (copied through,
 *                                                plus lighting.binding.json: see writeLighting)
 *   <rip-root>/<actor>/clips/<clip>.fbx         one animation clip each: the skeleton and one
 *                                                take, no meshes (clips/manifest.json lists
 *                                                every clip requested and what became of it)
 *   <rip-root>/<actor>/clips/<clip>.humanoid.json
 *                                                beside a humanoid clip's FBX (which then holds
 *                                                only the secondary bones): its muscle curves,
 *                                                docs/hgrp-humanoid-animation.md
 *   <rip-root>/<actor>/attachments/             the weapons and props Character Info mounts on
 *                                                the character: manifest.json (socket, local
 *                                                transform, hide parameter), one FBX + material
 *                                                set each, and their own clips
 *   <rip-root>/_common/<bodyType>/clips/        clip sets shared by body type, baked on one
 *                                                actor's rig (the manifest's `animator`), whose
 *                                                Avatar solves their humanoid clips
 *   <rip-root>/_global/renderpipeline.json      the HGRP volume / pipeline settings (copied)
 *
 * Per character:
 *   1. Blender headless FBX -> GLB (scripts/hgrp/convert-fbx.py), then each UV set moved to
 *      TEXCOORD_<Unity channel> (slotUvSets)
 *   2. copy the character's texture PNGs — the GLB itself carries no images: the engine binds
 *      every texture from textures/ through preset.json
 *   2b. attachments (attachments.mjs): each prefab through the same Blender step; the fixed
 *      ones (staticWeapon, deco) grafted into the GLB under their socket, their material sets
 *      joining preset.json; the weapon, which the user may swap for another of its type, written
 *      to the weapon library (_weapons/<id>/: glb, preset.json, textures/) once per run, its
 *      sockets recorded in attachments.json
 *   3. write preset.json: the export's, scoped to the GLB's materials and completed with the
 *      texture tiling (material-preset.mjs)
 *   4. rebuild the fur shells' layer fraction into TEXCOORD_1 where the source has no UV1
 *      (see rebuildFurLayers)
 *   5. verify the GLB with gltf-transform: skin/joints/IBM, per-primitive TEXCOORD_0/TANGENT/
 *      COLOR_0 (plus JOINTS_0/WEIGHTS_0 on skinned meshes; a rigid weapon has none), morph
 *      targets — fails loudly.
 *   6. clips: every clips/<clip>.fbx evaluated and baked onto the character glb's skeleton
 *      (clip-glb.mjs, no Blender involved) as clips/<clip>.glb, plus clips/index.json (name,
 *      duration, whether the clip moves the body); the engine joins them onto the model by
 *      node path. Humanoid clips are baked into the same files with their body solved from
 *      the muscle curves against the actor's Avatar (humanoid.mjs), and avatar.json is copied
 *      beside the model once its node paths are checked against the glb. Then each attachment's
 *      own clips, baked on its prefab and merged into the character clip of the same name
 *      tail, and attachments.json (where each mount sits, what hides it, which clips drive it).
 * Then the _common body-type clip sets, baked on the actor their manifest names (and, for
 * their humanoid clips, solved against that actor's Avatar) — only when no --chars filter is
 * given.
 * Last, the effects (vfx.mjs): the export's _vfx/ effect prefabs into assets/hgrp/_vfx/ and each
 * actor's vfx/triggers.json into <actor>/vfx.json.
 *
 * --preset-only rewrites preset.json (and the fur layers) without touching Blender or
 * textures — for a re-exported material set. --clips-only rebakes the clips of the selected
 * characters (and the _common sets) against the already converted models. --lighting-only
 * rewrites lighting.json and lighting.binding.json against the already converted models — for
 * a re-exported light rig. --weapons-only rebuilds the weapon library alone. --weather-only
 * cooks the character weather data (weather.mjs) alone, --roster-only the roster's names and
 * portraits (roster.mjs). --textures-only brings the KTX2 copies of the converted characters' and
 * weapons' textures in line with their presets (texture-compress.mjs); --compress-data-maps
 * adds the packed data maps to the compressed slots (DATA_SLOTS there). --vfx-only cooks
 * the effects (vfx.mjs) alone. --jobs N sets how
 * many actors convert at once and how many worker threads bake clips (default: CPU count).
 *
 * Output: packages/web-client/assets/hgrp/<actor>/{<actor>.glb, preset.json, lighting.json,
 * attachments.json, textures/, clips/}, assets/hgrp/_weapons/<weaponId>/ and
 * assets/hgrp/_common/<bodyType>/clips/. A full run rebuilds a
 * character's output folder from scratch, so nothing stale survives. The rip root is
 * machine-local and always passed as an argument.
 */

import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { compressModel, createModelIO } from './model-io.mjs';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { mat4, quat, vec3 } from 'gl-matrix';
import {
  attachmentFiles,
  attachmentPresetPaths,
  findActorFbx,
  graftAttachments,
  layoutRows,
  poseAtPrefabDefaults,
  readAttachmentClips,
  readAttachmentManifest,
  unityLocalToFbx,
  writePropClip,
  writeSkeletonModel,
  writeWeaponModel,
} from './attachments.mjs';
import { readAnimators } from './animator-controller.mjs';
import {
  bindFrame,
  describeAmbiguousBinds,
  glbPathsBelow,
  readBindPose,
  readGeometryRadius,
  readJointReach,
  readMeshTargets,
} from './clip-glb.mjs';
import { fbxHierarchy, fbxImpliedBinds, fbxPathsBelow } from './fbx-anim.mjs';
import { fbxMeshClusterBinds, fbxRestPose, readFbx } from './fbx-read.mjs';
import {
  actorOfAnimator,
  avatarBinding,
  avatarHumanBoneNames,
  describeOffsets,
  Humanoid,
  humanoidAvatarPath,
  humanoidRigCheck,
} from './humanoid.mjs';
import { startClipBaker } from './clip-cook.mjs';
import { compileFacialRig, writeFacialJson } from './facial.mjs';
import { completePreset, readRawMaterials } from './material-preset.mjs';
import { cookBattle } from './battle.mjs';
import { cookRoster } from './roster.mjs';
import { cookWeather } from './weather.mjs';
import { cookVfx } from './vfx.mjs';
import { packVfxLibrary } from './vfx-packs.mjs';
import {
  compressionPlan,
  compressTextures,
  describeCompression,
  useCompressedTextures,
} from './texture-compress.mjs';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const blenderBin = process.env.BLENDER_BIN || 'blender';

function parseArgs(argv) {
  const args = { chars: [], jobs: os.availableParallelism() };
  for (let i = 2; i < argv.length; i++) {
    if (argv[i] === '--src') args.src = argv[++i];
    else if (argv[i] === '--jobs') args.jobs = Number(argv[++i]);
    else if (argv[i] === '--chars') args.chars = argv[++i].split(',');
    else if (argv[i] === '--out') args.out = argv[++i];
    else if (argv[i] === '--preset-only') args.presetOnly = true;
    else if (argv[i] === '--clips-only') args.clipsOnly = true;
    else if (argv[i] === '--lighting-only') args.lightingOnly = true;
    else if (argv[i] === '--weapons-only') args.weaponsOnly = true;
    else if (argv[i] === '--vfx-only') args.vfxOnly = true;
    else if (argv[i] === '--battle-only') args.battleOnly = true;
    else if (argv[i] === '--weather-only') args.weatherOnly = true;
    else if (argv[i] === '--roster-only') args.rosterOnly = true;
    else if (argv[i] === '--textures-only') args.texturesOnly = true;
    else if (argv[i] === '--compress-data-maps') args.compressDataMaps = true;
  }
  if (!args.src) {
    console.error(
      'Usage: node scripts/hgrp/convert.mjs --src <rip-root> ' +
        '[--chars ardelia[,...]] ' +
        '[--preset-only | --clips-only | --lighting-only | --weapons-only | --vfx-only | --battle-only | --weather-only | --roster-only | --textures-only] ' +
        '[--compress-data-maps] [--jobs N]',
    );
    process.exit(1);
  }
  if (!(Number.isInteger(args.jobs) && args.jobs > 0)) {
    console.error('--jobs takes a positive integer');
    process.exit(1);
  }
  args.out = args.out || path.join(repoRoot, 'packages/web-client/assets/hgrp');
  return args;
}

// Every character folder in the rip: anything that is not a `_`-prefixed shared folder. A merged
// export links the folders it does not change, so a folder is whatever a stat (which follows
// links) says is one, not what the directory entry is.
function listActors(src) {
  return fs
    .readdirSync(src)
    .filter((name) => !name.startsWith('_') && fs.statSync(path.join(src, name)).isDirectory())
    .sort();
}

// The export's material set and, beside it, the Unity material objects of the model being
// converted (raw/materials_<model>; the GLB joins on the material name).
function readExportMaterials(actorDir, kind) {
  const presetPath = path.join(actorDir, 'preset.json');
  if (!fs.existsSync(presetPath)) {
    throw new Error(`No preset.json under ${actorDir}`);
  }
  const exported = JSON.parse(fs.readFileSync(presetPath, 'utf8'));
  const rawDir = path.join(actorDir, 'raw', `materials_${kind}`);
  const raw = fs.existsSync(rawDir) ? readRawMaterials(rawDir) : new Map();
  return { exported, raw };
}

function resetDir(outDir) {
  fs.rmSync(outDir, { recursive: true, force: true });
  fs.mkdirSync(outDir, { recursive: true });
}

// Actors convert concurrently, so each one's lines are held and printed as one block when it is
// done; within a block they keep the order a serial run prints them in.
function createLog() {
  const lines = [];
  return {
    log: (text) => lines.push(['log', text]),
    warn: (text) => lines.push(['warn', text]),
    error: (text) => lines.push(['error', text]),
    flush() {
      for (const [level, text] of lines) console[level](text);
      lines.length = 0;
    },
  };
}

// Run `fn` over `items` with at most `limit` calls in flight
async function forEachConcurrent(items, limit, fn) {
  let next = 0;
  const lanes = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) await fn(items[next++]);
  });
  await Promise.all(lanes);
}

function runBlender(fbx, glbPath, log) {
  const child = spawn(blenderBin, [
    '--background',
    '--python',
    path.join(repoRoot, 'scripts/hgrp/convert-fbx.py'),
    '--',
    fbx,
    glbPath,
  ]);
  let stdout = '';
  let stderr = '';
  child.stdout.setEncoding('utf8').on('data', (chunk) => (stdout += chunk));
  child.stderr.setEncoding('utf8').on('data', (chunk) => (stderr += chunk));
  return new Promise((resolve) => {
    child.on('error', (error) => resolve(error.message));
    child.on('close', (status) => {
      log.log(
        stdout
          .split('\n')
          .filter((line) => line.startsWith('[convert]'))
          .join('\n'),
      );
      resolve(status === 0 && fs.existsSync(glbPath) ? undefined : stderr);
    });
  });
}

const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47]);

// `only`: the file names to copy, when not the whole folder
function copyTextures(srcTexDir, outTexDir, only) {
  fs.mkdirSync(outTexDir, { recursive: true });
  let copied = 0;
  let converted = 0;
  for (const file of only ?? fs.readdirSync(srcTexDir)) {
    if (!file.toLowerCase().endsWith('.png')) continue;
    const srcPath = path.join(srcTexDir, file);
    const outPath = path.join(outTexDir, file);
    const head = Buffer.alloc(4);
    const fd = fs.openSync(srcPath, 'r');
    fs.readSync(fd, head, 0, 4, 0);
    fs.closeSync(fd);
    if (head.equals(PNG_MAGIC)) {
      fs.copyFileSync(srcPath, outPath);
    } else {
      // AssetRipper mislabels its TGA exports as .png; browsers cannot decode TGA, so
      // convert to real PNG here. sips is macOS-only — same machines this rip lives on.
      const tmpTga = outPath.replace(/\.png$/i, '.tmp.tga');
      fs.copyFileSync(srcPath, tmpTga);
      const result = spawnSync('sips', ['-s', 'format', 'png', tmpTga, '--out', outPath], {
        encoding: 'utf8',
      });
      fs.rmSync(tmpTga);
      if (result.status !== 0) {
        throw new Error(`sips conversion failed for ${file}: ${result.stderr}`);
      }
      converted++;
    }
    copied++;
  }
  return { copied, converted };
}

// The export names a mesh's UV layers after the Unity channel they came from and a mesh has
// only the channels it uses (most are UV0 + UV2: the fur layer / VFX mask set, UV1, is rare),
// so Blender's exporter — which numbers TEXCOORD_n by layer position — would hand the engine
// UV2's data as TEXCOORD_1. convert-fbx.py records the channel list on the mesh
// (`hgrpUvSets`, as glTF mesh extras) and each set is moved back to TEXCOORD_<channel> here;
// a channel the mesh lacks stays absent, which the loader reads as zeros — the same value a
// missing vertex stream has in Unity.
const UV_SETS_EXTRA = 'hgrpUvSets';

// A Unity SkinnedMeshRenderer carries its own bindposes, so two meshes on one skeleton may
// have been skinned in different frames or poses, and the export keeps the difference in each
// mesh's skin clusters (TransformLink = the bone's world matrix at bind time, per mesh):
// Typhoea's tail is bound upright while its VFX copies and the stones at its root were bound
// with the joints turned a quarter turn about x — the whole file has one such frame — and
// liino / lizhiyan / wulfa / antal bind a few meshes in another POSE, bone by bone. Blender
// gives an armature one rest pose, built from one cluster per bone, and skins every mesh with
// it: a mesh bound elsewhere deforms as if its bind frame were the armature's (the tail's VFX
// copy lands in front of the character, rotated 90 degrees), and a bone that only such meshes
// bind gets its rest itself placed in the other frame, a metre from its parent.
//
// glTF has the game's semantics available — a skin per mesh, the same joints with their own
// inverse bind matrices — so, in the glb's rest frame (equal to the FBX bind world of the
// clusters Blender used, to 1e-6):
//   1. the file's frames: for a bone with several distinct cluster binds, the one nearest the
//      FBX Pose node (the hierarchy's bind pose, exact for the accessory joints, a posed
//      difference for fingers) is the body's, and each other one is a frame F = c x body^-1;
//   2. a bone's body bind is F^-1 x c over its candidates and the frames, the one nearest the
//      Pose — a frame other than identity only on a clear match, so a bone the Pose holds in
//      another pose keeps its cluster as is;
//   3. a joint no mesh binds takes the bind its skinned children other than humanoid bones
//      imply through their default locals (fbx-anim.mjs fbxImpliedBinds) — Blender rests it at the Pose, which for
//      sweetpie's weightless arm bones is the T-pose while their helpers were bound in the
//      A-pose;
//   4. a joint whose glb rest is not its bind is moved onto it, parents first (the shared
//      skin's inverse bind follows; clip-glb.mjs readBindPose then takes the glb rest as such a
//      joint's bind);
//   5. a mesh with a cluster that disagrees with a joint's rest gets its own skin,
//      IBM_mesh = IBM_shared x rest x TL_mesh^-1, and sits at rest where rest x TL_mesh^-1
//      puts it — on the tail — following the joints from there.
// A character whose clusters all agree with the rest is left untouched.
const BIND_FRAME_TOLERANCE = 1e-3;
// How close F^-1 x cluster must come to the Pose for a frame other than identity to be believed
const BIND_FRAME_MATCH = 0.1;

function matrixDeviation(a, b) {
  let deviation = 0;
  for (let i = 0; i < 16; i++) deviation = Math.max(deviation, Math.abs(a[i] - b[i]));
  return deviation;
}

const IDENTITY = mat4.create();

function describeRotation(m) {
  const axis = vec3.create();
  const angle = (quat.getAxisAngle(axis, mat4.getRotation(quat.create(), m)) * 180) / Math.PI;
  const t = mat4.getTranslation(vec3.create(), m);
  return (
    `${angle.toFixed(1)} deg about [${Array.from(axis, (v) => v.toFixed(2)).join(', ')}], ` +
    `offset [${Array.from(t, (v) => v.toFixed(3)).join(', ')}] m`
  );
}

function describeFrameChange(transforms) {
  const uniform = transforms.every(
    (transform) => matrixDeviation(transform, transforms[0]) < BIND_FRAME_TOLERANCE,
  );
  return uniform ? `one frame: ${describeRotation(transforms[0])}` : 'a different pose per joint';
}

async function alignBindFrames(glbPath, fbxPath) {
  const tree = readFbx(fbxPath);
  const hierarchy = fbxHierarchy(tree);
  if (hierarchy.roots.length !== 1) {
    throw new Error(`${fbxPath}: expected one root node, found ${hierarchy.roots.length}`);
  }
  const fbxPaths = fbxPathsBelow(hierarchy.roots[0]);
  const fbxPathOfId = new Map([...fbxPaths].map(([path, node]) => [node.id, path]));
  const meshBinds = fbxMeshClusterBinds(tree);
  const pose = fbxRestPose(tree);

  const io = createModelIO();
  const doc = await io.read(glbPath);
  const root = doc.getRoot();
  const tops = (root.getDefaultScene() ?? root.listScenes()[0])?.listChildren() ?? [];
  if (tops.length !== 1) {
    throw new Error(`${glbPath}: expected one scene root, found ${tops.length}`);
  }
  const glbPaths = glbPathsBelow(tops[0]);
  const skins = root.listSkins();
  // A rigid prop (a weapon with no armature) has no bind frames to align
  if (skins.length === 0) return [];
  if (skins.length !== 1) {
    throw new Error(`${glbPath}: expected one skin from Blender, found ${skins.length}`);
  }
  const shared = skins[0];
  const joints = shared.listJoints();
  const jointIndex = new Map(joints.map((joint, i) => [joint, i]));
  const sharedIbm = Float32Array.from(shared.getInverseBindMatrices().getArray());
  const jointOfBone = (boneId) => {
    const joint = glbPaths.byPath.get(fbxPathOfId.get(boneId));
    return joint && jointIndex.has(joint) ? joint : undefined;
  };
  const parentOf = new Map();
  for (const node of root.listNodes())
    for (const child of node.listChildren()) parentOf.set(child, node);
  const worlds = new Map();
  const restWorlds = () => {
    const local = mat4.create();
    const stack = [[tops[0], undefined]];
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
  };
  restWorlds();

  // The distinct cluster binds of every joint, with the meshes holding each
  const candidates = new Map();
  for (const [mesh, bones] of meshBinds) {
    for (const { boneId, link } of bones) {
      const joint = jointOfBone(boneId);
      if (!joint) continue;
      const known = candidates.get(joint) ?? [];
      const same = known.find(
        (candidate) => matrixDeviation(candidate.link, link) < BIND_FRAME_TOLERANCE,
      );
      if (same) same.meshes.push(mesh);
      else known.push({ link, meshes: [mesh] });
      candidates.set(joint, known);
    }
  }
  const poseOf = (joint) => pose.get(joint.getName());

  const frames = [IDENTITY];
  for (const [joint, known] of candidates) {
    const target = poseOf(joint);
    if (known.length < 2 || !target) continue;
    const body = known.reduce((a, b) =>
      matrixDeviation(a.link, target) <= matrixDeviation(b.link, target) ? a : b,
    );
    for (const candidate of known) {
      if (candidate === body) continue;
      const frame = mat4.multiply(
        mat4.create(),
        candidate.link,
        mat4.invert(mat4.create(), body.link),
      );
      if (!frames.some((f) => matrixDeviation(f, frame) < BIND_FRAME_TOLERANCE)) frames.push(frame);
    }
  }
  const report = [];
  if (frames.length > 1) {
    report.push(
      `${frames.length - 1} other bind frame(s): ${frames.slice(1).map(describeRotation).join('; ')}`,
    );
  }

  const binds = new Map();
  for (const [joint, known] of candidates) {
    const target = poseOf(joint) ?? worlds.get(joint);
    let best;
    for (const candidate of known) {
      for (const [index, frame] of frames.entries()) {
        const bind = mat4.multiply(
          mat4.create(),
          mat4.invert(mat4.create(), frame),
          candidate.link,
        );
        const deviation = matrixDeviation(bind, target);
        if (index > 0 && deviation > BIND_FRAME_MATCH) continue;
        if (!best || deviation < best.deviation - 1e-6)
          best = { bind, deviation, index, candidate };
      }
    }
    binds.set(joint, best);
  }
  const { binds: implied, disagreeing } = fbxImpliedBinds(
    hierarchy,
    (node) => {
      const joint = jointOfBone(node.id);
      return joint ? binds.get(joint)?.bind : undefined;
    },
    avatarHumanBoneNames(fbxPath),
  );
  for (const [boneId, bind] of implied) {
    const joint = jointOfBone(boneId);
    if (joint) binds.set(joint, { bind });
  }
  if (disagreeing.length > 0) {
    report.push(
      `${disagreeing.length} unskinned joint(s) whose skinned children disagree on their bind, rest kept: ${disagreeing.join(', ')}`,
    );
  }

  let changed = false;
  const depth = (node) => {
    let d = 0;
    for (let n = node; parentOf.get(n); n = parentOf.get(n)) d++;
    return d;
  };
  // Parents first, each checked against the rest worlds as moving its ancestors left them: a
  // joint whose own rest was right moves with a parent that did not
  const ordered = joints.filter((joint) => binds.has(joint)).sort((a, b) => depth(a) - depth(b));
  const initialWorlds = new Map(joints.map((joint) => [joint, mat4.clone(worlds.get(joint))]));
  for (const joint of ordered) {
    const { bind, index, candidate } = binds.get(joint);
    if (matrixDeviation(worlds.get(joint), bind) <= BIND_FRAME_TOLERANCE) continue;
    const from = mat4.getTranslation(vec3.create(), worlds.get(joint));
    const local = mat4.multiply(
      mat4.create(),
      mat4.invert(mat4.create(), worlds.get(parentOf.get(joint))),
      bind,
    );
    joint.setTranslation(Array.from(mat4.getTranslation(vec3.create(), local)));
    joint.setRotation(Array.from(mat4.getRotation(quat.create(), local)));
    joint.setScale(Array.from(mat4.getScaling(vec3.create(), local)));
    restWorlds();
    changed = true;
    const distance = vec3.distance(from, mat4.getTranslation(vec3.create(), bind)).toFixed(3);
    report.push(
      candidate
        ? `${joint.getName()}: rest built from ${candidate.meshes.map((m) => m.replace(/^S_actor_/, '')).join('+')} in frame ${index}, ` +
            `moved ${distance} m onto the skeleton's`
        : `${joint.getName()}: no mesh binds it, rest moved ${distance} m onto the bind its skinned children imply`,
    );
  }
  // The shared skin binds every joint at its rest, including one an ancestor's move carried
  // onto its bind without a move of its own
  for (const joint of joints) {
    if (matrixDeviation(initialWorlds.get(joint), worlds.get(joint)) <= BIND_FRAME_TOLERANCE)
      continue;
    mat4.invert(
      sharedIbm.subarray(jointIndex.get(joint) * 16, jointIndex.get(joint) * 16 + 16),
      worlds.get(joint),
    );
  }

  for (const node of root.listNodes()) {
    if (!node.getMesh() || node.getSkin() !== shared) continue;
    const bones = meshBinds.get(node.getName());
    if (!bones) {
      report.push(`${node.getName()}: no skin clusters in the FBX, shared skin kept`);
      continue;
    }
    const corrections = [];
    for (const { boneId, boneName, link } of bones) {
      const joint = jointOfBone(boneId);
      if (!joint) {
        report.push(`${node.getName()}: cluster bone ${boneName} is not a glb joint`);
        continue;
      }
      const transform = mat4.multiply(
        mat4.create(),
        worlds.get(joint),
        mat4.invert(mat4.create(), link),
      );
      if (matrixDeviation(transform, IDENTITY) > BIND_FRAME_TOLERANCE) {
        corrections.push({ jointIdx: jointIndex.get(joint), transform });
      }
    }
    if (corrections.length === 0) continue;

    const ibm = Float32Array.from(sharedIbm);
    for (const { jointIdx, transform } of corrections) {
      const own = ibm.subarray(jointIdx * 16, jointIdx * 16 + 16);
      mat4.multiply(own, own, transform);
    }
    const skin = doc
      .createSkin(`${node.getName()}_skin`)
      .setInverseBindMatrices(
        doc
          .createAccessor(`${node.getName()}_ibm`)
          .setType('MAT4')
          .setArray(ibm)
          .setBuffer(root.listBuffers()[0]),
      )
      .setSkeleton(shared.getSkeleton());
    for (const joint of joints) skin.addJoint(joint);
    node.setSkin(skin);
    changed = true;
    report.push(
      `${node.getName()}: ${corrections.length} of ${bones.length} joints bound in another frame ` +
        `(${describeFrameChange(corrections.map((c) => c.transform))}) -> own skin`,
    );
  }
  if (changed) {
    shared.getInverseBindMatrices().setArray(sharedIbm);
    await io.write(glbPath, doc);
  }
  return report;
}

async function slotUvSets(glbPath) {
  const io = createModelIO();
  const doc = await io.read(glbPath);
  const report = [];
  let changed = false;
  for (const mesh of doc.getRoot().listMeshes()) {
    const { [UV_SETS_EXTRA]: channels, ...extras } = mesh.getExtras();
    if (!Array.isArray(channels)) {
      throw new Error(
        `${mesh.getName()}: no ${UV_SETS_EXTRA} record — convert-fbx.py did not write it`,
      );
    }
    for (const prim of mesh.listPrimitives()) {
      const sets = channels.map((channel, i) => [channel, prim.getAttribute(`TEXCOORD_${i}`)]);
      if (sets.some(([, accessor]) => !accessor)) {
        throw new Error(
          `${mesh.getName()}: ${channels.length} UV channels recorded but fewer TEXCOORD sets exported`,
        );
      }
      for (let i = 0; i < channels.length; i++) prim.setAttribute(`TEXCOORD_${i}`, null);
      for (const [channel, accessor] of sets) prim.setAttribute(`TEXCOORD_${channel}`, accessor);
      if (channels.some((channel, i) => channel !== i)) changed = true;
    }
    mesh.setExtras(extras);
    changed = true;
    if (channels.some((channel, i) => channel !== i)) {
      report.push(
        `${mesh.getName()}: UV${channels.join('/UV')} -> TEXCOORD_${channels.join('/TEXCOORD_')}`,
      );
    }
  }
  if (changed) await io.write(glbPath, doc);
  return report;
}

async function readMaterialNames(glbPath) {
  const doc = await createModelIO().read(glbPath);
  return doc
    .getRoot()
    .listMaterials()
    .map((material) => material.getName());
}

// The fur shells are baked into the mesh: N copies of the base surface stacked along the
// normal a hair's breadth apart (Ardelia's skirt: 19 copies of 497 vertices, 26 µm steps —
// in both rips once the FBX is read in metres; read at the 2026-09 export's declared
// centimetres they looked 0.26 µm apart, see convert-fbx.py). The game's fur shader reads each
// shell's layer fraction — 0 at the root, 1 at the tip — from the mesh's second UV set, which
// the FBX does not carry. What the mesh does carry is its construction: the shells are appended
// one after another, so among the vertices that share one uv0 point — one stack — the vertex
// order is the shell order, which needs no spacing to be resolved at all. The shells of one stack are copies — same position to within microns, the
// same normal — while the two faces of a thin two-sided sheet (deepfin's fins: front and back
// 0.35 mm apart, normals opposed, shells interleaved) and mirrored parts share uv0 without
// being one stack, so a uv0 group is split by position and normal before it is read as a
// stack; seam duplicates sit side by side within a shell. The shell count is
// the gcd of the stack sizes, and the shells' mean offset along the base normal must run
// monotonically with the shell rank, which also tells the root end from the tip. Written as
// TEXCOORD_1 = (layer, 0) on the fur primitives only and tagged in the primitive's extras so a
// re-run recomputes it; a source that carries its own TEXCOORD_1 is left alone. Every other
// primitive keeps no second UV set and the engine reads 0 there.
const FUR_LAYERS_EXTRA = 'hgrpFurLayers';
const FUR_STACK_RADIUS = 0.002;
const FUR_STACK_NORMAL_DOT = 0.99;

function furShellLayers(prim, label) {
  const position = prim.getAttribute('POSITION');
  const normal = prim.getAttribute('NORMAL');
  const uv = prim.getAttribute('TEXCOORD_0');
  const count = position.getCount();
  const P = new Float32Array(count * 3);
  const N = new Float32Array(count * 3);
  const groups = new Map();
  const p = [0, 0, 0];
  const t = [0, 0];
  for (let i = 0; i < count; i++) {
    position.getElement(i, p);
    P.set(p, i * 3);
    normal.getElement(i, p);
    N.set(p, i * 3);
    uv.getElement(i, t);
    const key = `${t[0].toFixed(5)},${t[1].toFixed(5)}`;
    (groups.get(key) ?? groups.set(key, []).get(key)).push(i);
  }
  const dist = (a, b) =>
    Math.hypot(P[a * 3] - P[b * 3], P[a * 3 + 1] - P[b * 3 + 1], P[a * 3 + 2] - P[b * 3 + 2]);
  const aligned = (a, b) =>
    N[a * 3] * N[b * 3] + N[a * 3 + 1] * N[b * 3 + 1] + N[a * 3 + 2] * N[b * 3 + 2] >
    FUR_STACK_NORMAL_DOT;
  const stacks = [];
  for (const members of groups.values()) {
    const parts = [];
    for (const i of members) {
      const part = parts.find((s) => dist(s[0], i) < FUR_STACK_RADIUS && aligned(s[0], i));
      if (part) part.push(i);
      else parts.push([i]);
    }
    stacks.push(...parts);
  }

  const gcd = (a, b) => (b === 0 ? a : gcd(b, a % b));
  let shells = 0;
  for (const stack of stacks) shells = gcd(shells, stack.length);
  if (shells < 2) {
    return undefined;
  }

  const shellOf = new Int32Array(count);
  const offsets = new Float64Array(shells);
  const q = [0, 0, 0];
  const n = [0, 0, 0];
  for (const stack of stacks) {
    stack.sort((a, b) => a - b);
    const duplicates = stack.length / shells;
    position.getElement(stack[0], q);
    normal.getElement(stack[0], n);
    stack.forEach((i, rank) => {
      const shell = Math.floor(rank / duplicates);
      shellOf[i] = shell;
      position.getElement(i, p);
      offsets[shell] += (p[0] - q[0]) * n[0] + (p[1] - q[1]) * n[1] + (p[2] - q[2]) * n[2];
    });
  }
  let increasing = true;
  let decreasing = true;
  for (let shell = 1; shell < shells; shell++) {
    if (offsets[shell] <= offsets[shell - 1]) increasing = false;
    if (offsets[shell] >= offsets[shell - 1]) decreasing = false;
  }
  if (!increasing && !decreasing) {
    const steps = [...offsets].map((v) => ((v / stacks.length) * 1e6).toFixed(2)).join(' ');
    throw new Error(
      `${label}: shell offsets along the normal are not monotonic (${steps} µm) — the vertex order within a stack is not the shell order`,
    );
  }

  const attribute = new Float32Array(count * 2);
  for (let i = 0; i < count; i++) {
    attribute[i * 2] = (increasing ? shellOf[i] : shells - 1 - shellOf[i]) / (shells - 1);
  }
  return { attribute, shells, stacks: stacks.length, rootLast: !increasing };
}

async function rebuildFurLayers(glbPath, preset) {
  const furMaterials = new Set(
    Object.entries(preset.materials)
      .filter(([, material]) => material.floats?._UseCharacterFur === 1)
      .map(([name]) => name),
  );
  if (furMaterials.size === 0) return [];
  const io = createModelIO();
  const doc = await io.read(glbPath);
  const buffer = doc.getRoot().listBuffers()[0];
  const report = [];
  let written = false;
  for (const mesh of doc.getRoot().listMeshes()) {
    for (const prim of mesh.listPrimitives()) {
      const materialName = prim.getMaterial()?.getName();
      if (!furMaterials.has(materialName)) continue;
      const label = `${mesh.getName()} / ${materialName}`;
      if (prim.getAttribute('TEXCOORD_1') && !prim.getExtras()?.[FUR_LAYERS_EXTRA]) {
        report.push(`${label}: TEXCOORD_1 present in the source, kept`);
        continue;
      }
      const layers = furShellLayers(prim, label);
      if (!layers) {
        report.push(`${label}: no shell stack (one vertex per uv0), no layers written`);
        continue;
      }
      prim.setAttribute(
        'TEXCOORD_1',
        doc.createAccessor().setType('VEC2').setArray(layers.attribute).setBuffer(buffer),
      );
      prim.setExtras({
        ...prim.getExtras(),
        [FUR_LAYERS_EXTRA]: { shells: layers.shells, stacks: layers.stacks },
      });
      written = true;
      report.push(
        `${label}: ${layers.shells} shells over ${layers.stacks} stacks` +
          (layers.rootLast ? ' (root is the last shell)' : ''),
      );
    }
  }
  if (written) await io.write(glbPath, doc);
  return report;
}

// The clips the export wrote for one folder: the manifest names the rig they were baked on
// (`animator`, the prefab root's name) and lists every requested clip with its outcome; only
// `ok` rows have a file.
function readClipManifest(clipDir) {
  const manifestPath = path.join(clipDir, 'manifest.json');
  if (!fs.existsSync(manifestPath)) return undefined;
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  const references = readReferencePoses(path.dirname(clipDir));
  // A row whose `file` is null moves no bone: its curves file is the whole clip (a prop's child
  // switched on and off, blend shapes, Animator parameters)
  const clips = (manifest.clips ?? [])
    .filter((row) => row.status === 'ok' && (row.file || row.curvesFile))
    .map((row) => ({
      name: row.name,
      fbx: row.file ? path.join(clipDir, row.file) : undefined,
      sidecar: row.humanoid && row.humanoidFile ? path.join(clipDir, row.humanoidFile) : undefined,
      // A generic clip's Animator parameters (WeaponHide, Deco<n>Hide, …) and object curves
      curves: !row.humanoid && row.curvesFile ? path.join(clipDir, row.curvesFile) : undefined,
      events: row.events ?? [],
      reference: references.get(row.name),
    }));
  // An `ok` row whose files are not there is a broken delivery, not a clip to drop: a humanoid
  // row without its sidecar would otherwise vanish from the conversion without a word
  const missing = clips.flatMap((row) =>
    [row.fbx, row.sidecar, row.curves].filter((file) => file && !fs.existsSync(file)),
  );
  const skipped = (manifest.clips ?? []).filter((row) => row.status !== 'ok').length;
  return {
    animator: manifest.animator,
    clips: clips.filter(
      (row) =>
        ![row.fbx, row.sidecar, row.fbx ? undefined : row.curves].some(
          (file) => file && missing.includes(file),
        ),
    ),
    skipped,
    missing,
  };
}

// Clip name -> the file of its additive reference pose (animator/refposes/), for the clips an
// additive layer of the folder's controllers plays; empty for a folder without
function readReferencePoses(folder) {
  const dir = path.join(folder, 'animator', 'refposes');
  const indexPath = path.join(dir, 'index.json');
  const files = new Map();
  if (!fs.existsSync(indexPath)) return files;
  for (const row of JSON.parse(fs.readFileSync(indexPath, 'utf8')).clips ?? []) {
    if (row.file) files.set(row.clip, path.join(folder, 'animator', row.file));
  }
  return files;
}

// The Avatar the humanoid clips of a folder are solved against (humanoidAvatarPath): read, and
// every skeleton node path checked to exist on the model glb (the engine joins by the same
// paths).
async function readAvatarFor(folder, modelGlbPath) {
  const avatarPath = humanoidAvatarPath(folder);
  if (!avatarPath || !fs.existsSync(avatarPath)) return undefined;
  const rig = Humanoid.parseAvatar(JSON.parse(fs.readFileSync(avatarPath, 'utf8')));
  const doc = await createModelIO().read(modelGlbPath);
  const root = doc.getRoot();
  const top = (root.getDefaultScene() ?? root.listScenes()[0])?.listChildren()[0];
  const paths = glbPathsBelow(top);
  const missing = rig.nodes.filter((node) => !paths.byPath.has(node.path)).map((node) => node.path);
  if (missing.length > 0) {
    throw new Error(
      `avatar.json names ${missing.length} nodes the model lacks (first ${missing[0]})`,
    );
  }
  return { rig, avatarPath };
}

/**
 * Bake every clip of `<folder>/clips` (generic FBX clips, and humanoid sidecar + FBX pairs
 * solved against the folder's Avatar — humanoidAvatarPath) onto the character whose glb and
 * FBX are given, writing `<outClipsDir>/<clip>.glb`; the clips are baked by the native baker
 * (clip-cook.mjs). The output folder is
 * rebuilt from scratch. Returns `ok`, and for a folder with humanoid clips `avatar`: the
 * Avatar's path and its binding to the glb (avatarBinding), for the caller to write beside
 * the character's model.
 */
async function convertClips(
  log,
  folder,
  modelGlbPath,
  modelFbxPath,
  reach,
  outClipsDir,
  label,
  face,
  meshTargets,
) {
  const manifest = readClipManifest(path.join(folder, 'clips'));
  if (!manifest) {
    log.log(`[clips] ${label}: no clips/manifest.json, nothing to convert`);
    return { ok: true };
  }
  if (!fs.existsSync(modelGlbPath)) {
    log.error(`[clips] ${label}: model ${modelGlbPath} missing — convert the character first`);
    return { ok: false };
  }
  resetDir(outClipsDir);
  if (manifest.missing.length > 0) {
    log.error(
      `[clips] ${label}: ${manifest.missing.length} files the manifest lists are missing ` +
        `(first ${path.basename(manifest.missing[0])}) — the export folder is incomplete`,
    );
  }
  const hasHumanoid = manifest.clips.some((clip) => clip.sidecar);
  const avatar = hasHumanoid ? await readAvatarFor(folder, modelGlbPath) : undefined;
  if (hasHumanoid && !avatar) {
    throw new Error(`${folder} has humanoid clips but no Avatar to solve them against`);
  }
  const clips = manifest.clips.map((clip) => ({ ...clip, animator: manifest.animator }));
  const skipped = manifest.skipped;
  if (clips.length === 0) {
    log.log(`[clips] ${label}: 0 clips exported (${skipped} skipped by the export)`);
    return { ok: manifest.missing.length === 0 };
  }
  const t0 = Date.now();
  const bindPose = await readBindPose(modelFbxPath, modelGlbPath);
  const ambiguousBinds = describeAmbiguousBinds(bindPose);
  if (ambiguousBinds) log.warn(ambiguousBinds);
  const humanoidRig = avatar
    ? humanoidRigCheck(avatar.rig, bindPose.restByPath, bindPose.byPath)
    : undefined;
  if (humanoidRig && humanoidRig.offsets.length > 0) {
    log.log(
      `[clips] ${label}: the prefab's joint offsets differ from the Avatar's T-pose at ` +
        `${describeOffsets(humanoidRig.offsets)} (the prefab's are used; the hips are placed by the clips' root)`,
    );
  }
  let ok = manifest.missing.length === 0;
  const index = [];
  const baker = await clipBaker();
  const context = await baker.context({
    modelGlbPath,
    bindPose,
    reach,
    rig: avatar?.rig,
    face,
    meshTargets,
  });
  const results = await Promise.allSettled(
    clips.map((clip) => baker.bake(context, { clip, outClipsDir, label })),
  );
  baker.release(context);
  results.forEach((result, i) => {
    if (result.status === 'fulfilled') {
      for (const { level, text } of result.value.lines) log[level](text);
      if (result.value.row) index.push(result.value.row);
      return;
    }
    ok = false;
    const error = result.reason;
    log.error(
      `[clips] ${label}/${clips[i].name}: FAILED ${error instanceof Error ? error.message : error}`,
    );
  });
  // What the engine needs to know about a clip before fetching it: how long it is and whether
  // it moves the body (the default clip must; an overlay fragment played alone flings the cloth)
  index.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  fs.writeFileSync(path.join(outClipsDir, 'index.json'), JSON.stringify({ clips: index }, null, 2));
  log.log(
    `[clips] ${label}: ${clips.length} clips in ${((Date.now() - t0) / 1000).toFixed(0)}s ` +
      `(${index.filter((c) => c.drivesBody).length} move the body, ${index.filter((c) => c.humanoid).length} ` +
      `humanoid, ${index.filter((c) => c.facial).length} with a face clip; ${skipped} skipped by the ` +
      `export; bind pose from ${bindPose.skinned} skinned bones)`,
  );
  return {
    ok,
    avatar: avatar
      ? { path: avatar.avatarPath, binding: avatarBinding(avatar.rig, humanoidRig, bindPose) }
      : undefined,
  };
}

// The shared body-type clip sets: each folder's manifest names the actor whose rig it was
// baked on, and the clips land beside the characters under _common/<bodyType>/clips.
async function convertCommonClips(src, out) {
  const commonDir = path.join(src, '_common');
  if (!fs.existsSync(commonDir)) return true;
  let ok = true;
  await Promise.all(
    fs
      .readdirSync(commonDir)
      .sort()
      .map(async (bodyType) => {
        const folder = path.join(commonDir, bodyType);
        const manifest = readClipManifest(path.join(folder, 'clips'));
        if (!manifest) return;
        const log = createLog();
        const actor = actorOfAnimator(manifest?.animator);
        if (!actor) {
          log.error(
            `[clips] _common/${bodyType}: manifest names no actor rig (${manifest?.animator})`,
          );
          ok = false;
        } else {
          const skeleton = await skeletonModelOf(
            path.join(out, actor, `${actor}.glb`),
            path.join(out, actor),
          );
          const converted = await convertClips(
            log,
            folder,
            skeleton.path,
            findActorFbx(path.join(src, actor), actor).fbx,
            await characterReach(path.join(out, actor, `${actor}.glb`), path.join(out, actor)),
            path.join(out, '_common', bodyType, 'clips'),
            `_common/${bodyType} (on ${actor})`,
            undefined,
            await readMeshTargets(
              path.join(out, actor, `${actor}.glb`),
              findActorFbx(path.join(src, actor), actor).fbx,
            ),
          );
          skeleton.dispose();
          ok = ok && converted.ok;
        }
        log.flush();
      }),
  );
  return ok;
}

async function verifyGlb(glbPath, log) {
  const doc = await createModelIO().read(glbPath);
  const root = doc.getRoot();
  const skins = root.listSkins();
  const meshes = root.listMeshes();
  const problems = [];

  if (skins.length === 0) problems.push('no skin');
  for (const skin of skins) {
    if (!skin.getInverseBindMatrices()) problems.push(`skin ${skin.getName()}: no IBM`);
  }

  // Units: the game's characters are metres tall and the exporter parks only its Z-up to
  // Y-up rotation on the scene root, never a scale. An FBX read at a wrong unit fails both
  // (convert-fbx.py reads UnitScaleFactor and cancels it; this is the check that it did).
  const scene = root.getDefaultScene() ?? root.listScenes()[0];
  for (const node of scene?.listChildren() ?? []) {
    const scale = node.getScale();
    if (scale.some((v) => Math.abs(v - 1) > 1e-3)) {
      problems.push(`scene root ${node.getName()} is scaled [${scale.map((v) => v.toFixed(4))}]`);
    }
  }
  let minY = Infinity;
  let maxY = -Infinity;
  const p = [0, 0, 0];
  for (const mesh of meshes) {
    for (const prim of mesh.listPrimitives()) {
      const position = prim.getAttribute('POSITION');
      for (let i = 0; i < position.getCount(); i++) {
        position.getElement(i, p);
        if (p[1] < minY) minY = p[1];
        if (p[1] > maxY) maxY = p[1];
      }
    }
  }
  const height = maxY - minY;
  if (!(height > 0.3 && height < 8)) {
    problems.push(`model height ${height.toFixed(4)} m is not a character's — check the FBX unit`);
  }

  // A mesh on a node without a skin is rigid — a weapon parented to a hand joint — and carries
  // no JOINTS_0/WEIGHTS_0 by design; the engine draws it in its node's frame.
  const skinnedMeshes = new Set();
  for (const node of root.listNodes()) {
    if (node.getMesh() && node.getSkin()) skinnedMeshes.add(node.getMesh());
  }
  const rigid = [];
  let morphTargets = 0;
  for (const mesh of meshes) {
    if (!skinnedMeshes.has(mesh)) rigid.push(mesh.getName());
    for (const prim of mesh.listPrimitives()) {
      morphTargets += prim.listTargets().length;
      const required = skinnedMeshes.has(mesh)
        ? ['TEXCOORD_0', 'TANGENT', 'JOINTS_0', 'WEIGHTS_0', 'COLOR_0']
        : ['TEXCOORD_0', 'TANGENT', 'COLOR_0'];
      for (const attr of required) {
        if (!prim.getAttribute(attr)) {
          problems.push(`${mesh.getName()}: missing ${attr}`);
        }
      }
    }
  }

  log.log(
    `[verify] meshes=${meshes.length} skins=${skins.length}` +
      ` joints=${skins[0]?.listJoints().length ?? 0}` +
      ` materials=${root.listMaterials().length} morphTargets=${morphTargets}` +
      ` height=${height.toFixed(3)}m` +
      (rigid.length > 0 ? ` rigid=${rigid.join(',')}` : ''),
  );
  log.log(
    `[verify] material names: ${root
      .listMaterials()
      .map((m) => m.getName())
      .join(', ')}`,
  );
  return problems;
}

const {
  src,
  chars,
  out,
  presetOnly,
  clipsOnly,
  lightingOnly,
  weaponsOnly,
  vfxOnly,
  battleOnly,
  weatherOnly,
  rosterOnly,
  texturesOnly,
  compressDataMaps,
  jobs,
} = parseArgs(process.argv);

// The character weather data is JSON and a few textures, independent of every actor
if (weatherOnly) {
  cookWeather({ src, out });
  process.exit(0);
}
// The roster's names and portraits likewise (roster.mjs)
const hasSquadUI = fs.existsSync(path.join(src, '_global', 'ui', 'ui.json'));
if (rosterOnly) {
  cookRoster({ src, out });
  process.exit(0);
}
// The character's Avatar (verbatim) and its binding to the glb go beside the model, once
// convertClips has checked the Avatar against the glb and measured the binding
function writeAvatar(avatar, outDir) {
  if (!avatar) return;
  fs.copyFileSync(avatar.path, path.join(outDir, 'avatar.json'));
  fs.writeFileSync(path.join(outDir, 'avatar.binding.json'), JSON.stringify(avatar.binding));
}
const actors =
  weaponsOnly || vfxOnly || battleOnly ? [] : chars.length > 0 ? chars : listActors(src);
let failed = false;
// Started on the first clip a run bakes: a run without clips needs no Rust toolchain
let clipBakerStarted;
const clipBaker = () => (clipBakerStarted ??= startClipBaker({ threads: jobs }));

// A texture folder's compressible PNGs replaced by KTX2, and the presets sampling it (`presets`:
// { file, materials: json -> materials object }) rewritten to name the KTX2 files; `keep`
// names files loaded by name outside the presets
async function compressFolder(log, texDir, presets, keep = new Set()) {
  const documents = presets.map(({ file, materials }) => {
    const json = readJson(file);
    return { file, json, materials: materials(json) };
  });
  const plan = compressionPlan(
    documents.map((document) => document.materials),
    { dataMaps: compressDataMaps, keep },
  );
  const result = await compressTextures(await clipBaker(), texDir, plan);
  for (const { file, json, materials } of documents) {
    useCompressedTextures(materials, result.compressed);
    fs.writeFileSync(file, JSON.stringify(json, null, 2));
  }
  log.log(describeCompression(result));
}

function readJson(file) {
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

// The effect library's presets (one per effect, `_vfx/` and `_vfx/entity/`), and the PNGs its
// other files name directly (an entity effect's dissolve texture), which stay PNG
function vfxPresets() {
  const dir = path.join(out, VFX_FOLDER);
  const presets = [];
  const keep = new Set();
  for (const sub of ['', 'entity']) {
    const folder = path.join(dir, sub);
    if (!fs.existsSync(folder)) continue;
    for (const name of fs.readdirSync(folder)) {
      if (!name.endsWith('.json')) continue;
      const file = path.join(folder, name);
      if (name.endsWith('.preset.json')) {
        presets.push({ file, materials: (json) => json.materials });
      } else {
        for (const match of fs.readFileSync(file, 'utf8').matchAll(/"([^"/]+\.png)"/g)) {
          keep.add(match[1]);
        }
      }
    }
  }
  return { presets, keep };
}

// The character's preset and its world weapons' (convertWorldWeapons), which sample its textures
function actorPresets(outDir) {
  const worldDir = path.join(outDir, WORLD_FOLDER);
  const world = fs.existsSync(worldDir)
    ? fs
        .readdirSync(worldDir, { withFileTypes: true })
        .filter((entry) => entry.isDirectory())
        .map((entry) => path.join(worldDir, entry.name, 'preset.json'))
        .filter((file) => fs.existsSync(file))
    : [];
  return [path.join(outDir, 'preset.json'), ...world].map((file) => ({
    file,
    materials: (json) => json.materials,
  }));
}

// Every preset sampling the weapon library's shared textures: each model's and its refined
// variant's
function weaponPresets() {
  const dir = path.join(out, WEAPONS_FOLDER);
  return fs
    .readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && entry.name !== 'textures')
    .flatMap((entry) => {
      const presets = [];
      const preset = path.join(dir, entry.name, 'preset.json');
      const refined = path.join(dir, entry.name, REFINED_FILE);
      if (fs.existsSync(preset))
        presets.push({ file: preset, materials: (json) => json.materials });
      if (fs.existsSync(refined)) {
        presets.push({ file: refined, materials: (json) => json.preset.materials });
      }
      return presets;
    });
}

const globalConfig = path.join(src, '_global', 'renderpipeline.json');
if (!presetOnly && !lightingOnly && !vfxOnly && !battleOnly && fs.existsSync(globalConfig)) {
  fs.mkdirSync(path.join(out, '_global'), { recursive: true });
  fs.copyFileSync(globalConfig, path.join(out, '_global', 'renderpipeline.json'));
  console.log('[convert] copied _global/renderpipeline.json');
}

// The model a character's clips are baked on: its glb without the mounts (attachments.mjs
// writeSkeletonModel) when attachments.json lists any, else the glb itself.
let skeletonCount = 0;
async function skeletonModelOf(glbPath, outDir) {
  const layoutPath = path.join(outDir, 'attachments.json');
  if (!fs.existsSync(layoutPath)) return { path: glbPath, dispose: () => {} };
  const mounts = JSON.parse(fs.readFileSync(layoutPath, 'utf8')).mounts;
  // Unique per call: the _common sets baked on one actor run concurrently
  const skeletonPath = path.join(outDir, `.skeleton-${++skeletonCount}-${path.basename(glbPath)}`);
  // A mount nested in another goes with its host
  const roots = mounts
    .map((mount) => mount.path)
    .filter((p, _, all) => !all.some((other) => other !== p && p.startsWith(`${other}/`)));
  await writeSkeletonModel(glbPath, roots, skeletonPath);
  return { path: skeletonPath, dispose: () => fs.rmSync(skeletonPath, { force: true }) };
}

// The reach of every joint of a character (clip-glb.mjs readJointReach), measured on the full glb
// with its grafted mounts and, on each weapon socket, the largest library weapon of its type.
const weaponRadii = new Map();
async function characterReach(glbPath, outDir) {
  const layoutPath = path.join(outDir, ATTACHMENTS_FILE);
  const weapon = fs.existsSync(layoutPath)
    ? JSON.parse(fs.readFileSync(layoutPath, 'utf8')).weapon
    : undefined;
  const mounted = new Map();
  if (weapon) {
    if (!weaponRadii.has(weapon.type)) weaponRadii.set(weapon.type, weaponRadius(weapon.type));
    const radius = await weaponRadii.get(weapon.type);
    for (const socket of weapon.sockets) mounted.set(socket.path, radius);
  }
  return readJointReach(glbPath, mounted);
}

async function weaponRadius(type) {
  const indexPath = path.join(out, WEAPONS_FOLDER, 'index.json');
  if (!fs.existsSync(indexPath)) {
    throw new Error(`no ${indexPath}: the weapon library must be converted before the clips`);
  }
  const models = new Set(
    Object.values(JSON.parse(fs.readFileSync(indexPath, 'utf8')).weapons)
      .filter((weapon) => weapon.type === type)
      .map((weapon) => weapon.model),
  );
  if (models.size === 0) throw new Error(`the weapon library has no ${type}`);
  const radii = await Promise.all(
    [...models].map((model) =>
      readGeometryRadius(path.join(out, WEAPONS_FOLDER, model, `${model}.glb`)),
    ),
  );
  return Math.max(...radii);
}

// bindFrame of a node and of its parent, looked up by the node's name (face rig bones are named,
// not pathed); a name that is not one node's is an error, not a guess between them
function nodeFramesByName(bindPose) {
  const paths = new Map();
  for (const nodePath of bindPose.glbRestByPath.keys()) {
    const name = nodePath.slice(nodePath.lastIndexOf('/') + 1);
    paths.set(name, paths.has(name) ? null : nodePath);
  }
  return (name) => {
    const nodePath = paths.get(name);
    if (!nodePath) throw new Error(`${name}: ${nodePath === null ? 'several nodes' : 'no node'}`);
    const parentPath = nodePath.slice(0, Math.max(0, nodePath.lastIndexOf('/')));
    if (!parentPath) throw new Error(`${name}: a scene root has no parent frame`);
    return { frame: bindFrame(bindPose, nodePath), parentFrame: bindFrame(bindPose, parentPath) };
  };
}

// A character's clips, with the face clip each body clip plays with, then what goes beside the
// model once the clips are checked against it: the Avatar and its binding, and facial.json.
async function convertActorClips(log, actor, actorDir, glbPath, fbx, outDir) {
  const skeleton = await skeletonModelOf(glbPath, outDir);
  const rigFile = path.join(actorDir, 'facial', 'facemorph_avatar.json');
  let face;
  let nodeNames;
  if (fs.existsSync(rigFile)) {
    const doc = await createModelIO().read(glbPath);
    nodeNames = new Set(
      doc
        .getRoot()
        .listNodes()
        .map((node) => node.getName()),
    );
    face = { actorDir, actor, ctrls: compileFacialRig(rigFile, nodeNames).ctrls };
  }
  const clips = await convertClips(
    log,
    actorDir,
    skeleton.path,
    fbx,
    await characterReach(glbPath, outDir),
    path.join(outDir, 'clips'),
    actor,
    face,
    await readMeshTargets(glbPath, fbx),
  );
  skeleton.dispose();
  writeAvatar(clips.avatar, outDir);
  if (face) {
    const report = writeFacialJson(
      actorDir,
      path.join(src, '_global', 'facial'),
      nodeNames,
      nodeFramesByName(await readBindPose(fbx, glbPath)),
      outDir,
    );
    log.log(`[facial] ${actor}: ${report}`);
  }
  return clips.ok;
}

// The Character Info light rig beside the model, and lighting.binding.json: per follower anchor
// (lighting.json `followAnchors.nodes`), the fixed change from the node's FBX frame to its glb
// frame, fbxBind⁻¹ · glbRest — what avatarBinding measures for the Avatar's bones. A follower
// offsets its light by the anchor's Unity rotation, and Blender's glTF export re-frames a node
// that is no skinned joint (Head_Local comes out turned 90° about x), so the posed glb node's
// rotation is the FBX's (Unity's, mirrored in x) only once this frame is taken back out.
// The rig lights a model through its CharUIModelMono (InitLightFollower hands the followers its
// bip001 / head_local), which only a uimodel has: an actor shown by its postmodel is never lit
// by it, and its export carries no follower anchors to bind, so it gets no rig.
async function writeLighting(log, actorDir, { fbx, kind }, glbPath, outDir) {
  const source = path.join(actorDir, 'lighting.json');
  if (kind !== 'uimodel') {
    fs.rmSync(path.join(outDir, 'lighting.json'), { force: true });
    fs.rmSync(path.join(outDir, 'lighting.binding.json'), { force: true });
    if (fs.existsSync(source)) log.log(`[lighting] ${kind}: no Character Info light rig`);
    return;
  }
  if (!fs.existsSync(source)) return;
  fs.copyFileSync(source, path.join(outDir, 'lighting.json'));
  const nodes = JSON.parse(fs.readFileSync(source, 'utf8')).followAnchors?.nodes;
  const bindingPath = path.join(outDir, 'lighting.binding.json');
  if (!nodes) {
    fs.rmSync(bindingPath, { force: true });
    return;
  }
  const bindPose = await readBindPose(fbx, glbPath);
  const anchors = {};
  for (const [key, nodePath] of Object.entries(nodes)) {
    let frame;
    try {
      frame = bindFrame(bindPose, nodePath);
    } catch (error) {
      throw new Error(`light follower anchor ${key}: ${error.message}`);
    }
    anchors[key] = { path: nodePath, frame: { rotation: [...frame.rotation] } };
  }
  fs.writeFileSync(bindingPath, JSON.stringify({ anchors }));
  log.log(`[lighting] follower anchors: ${Object.keys(anchors).join(', ')}`);
}

async function writePreset(log, { exported, raw }, texDir, glbPath, outDir, attachments) {
  const names = new Set(await readMaterialNames(glbPath));
  const { preset, completed } = completePreset(exported, raw, texDir, names);
  // The attachments' material sets ship complete (texture tiling included) and have no raw/
  // objects to complete from; their textures are in the character's textures/
  for (const file of attachments ? attachmentPresetPaths(attachments) : []) {
    const set = JSON.parse(fs.readFileSync(file, 'utf8'));
    for (const [name, material] of Object.entries(set.materials ?? {})) {
      if (!names.has(name)) continue;
      const known = preset.materials[name];
      if (known && JSON.stringify(known) !== JSON.stringify(material)) {
        log.warn(
          `[preset] ${name}: ${path.basename(file)} differs from the character's entry, kept the character's`,
        );
        continue;
      }
      preset.materials[name] = material;
    }
  }
  const presetPath = path.join(outDir, 'preset.json');
  fs.writeFileSync(presetPath, JSON.stringify(preset, null, 2));
  log.log(
    `[preset] wrote ${Object.keys(preset.materials).length} of the export's ` +
      `${Object.keys(exported.materials).length} materials -> ${presetPath}` +
      ` (${completed} texture transforms completed from raw/)`,
  );
  const unmatched = [...names].filter((name) => !preset.materials[name]);
  if (unmatched.length > 0) {
    log.warn(`[preset] glb materials without a preset entry: ${unmatched.join(', ')}`);
  }
  for (const line of await rebuildFurLayers(glbPath, preset)) log.log(`[fur] ${line}`);
}

// The attachment prefabs of a character (attachments.mjs), each converted through the same
// Blender step as the model into `workDir`, with its bind pose for placing what mounts on it
// and for baking its clips.
async function prepareAttachments(log, actorDir, workDir) {
  const attachments = readAttachmentManifest(actorDir);
  if (!attachments || attachments.mounts.length === 0) return undefined;
  resetDir(workDir);
  const prepared = new Map();
  for (const file of attachmentFiles(attachments)) {
    const glbPath = path.join(workDir, file.replace(/\.fbx$/i, '.glb'));
    prepared.set(file, await preparePrefab(log, path.join(attachments.dir, file), glbPath));
  }
  return { ...attachments, prepared };
}

// A prefab FBX (attachment or weapon) through the model's Blender step and bind-frame
// alignment, with its bind pose for placing what mounts on it and for baking its clips
async function preparePrefab(log, fbx, glbPath) {
  const file = path.basename(fbx);
  const error = await runBlender(fbx, glbPath, log);
  if (error !== undefined) throw new Error(`blender failed for ${file}:\n${error}`);
  for (const line of await alignBindFrames(glbPath, fbx)) log.log(`[prefab] ${file}: ${line}`);
  for (const line of await slotUvSets(glbPath)) log.log(`[prefab] ${file}: ${line}`);
  const bindPose = await readBindPose(fbx, glbPath);
  const moved = await poseAtPrefabDefaults(glbPath, bindPose);
  if (moved.length > 0) {
    log.log(
      `[prefab] ${file}: ${moved.length} nodes posed at their prefab default (${moved.join(', ')})`,
    );
  }
  return { fbx, glbPath, bindPose };
}

const ATTACHMENTS_FILE = 'attachments.json';
const ANIMATOR_FILE = 'animator.json';
// Prop clips live below the character's clips, one folder per mount: `clips/props/<mount>/`
const PROP_CLIPS = 'props';

/**
 * The character's Animator state machine and its props' clips (export README "Animator state
 * machines"). The client plays a state by full path on the character's Animator and on every
 * prop's alike, and each Animator plays the clip of its own state of that path — so which clip a
 * prop plays is a property of the character's STATE, not of the character's clip (camille's
 * `ui_overview_to_weapon_01` plays in Weapon.FromOverview with the prop's own entrance and in
 * Weapon.FromDocument with its disappear clip). Each prop clip a state names is baked on the
 * prop's converted glb (its object curves included: pelica's notebook is switched off through
 * Mesh_all's m_IsActive in the Relax states) and rewritten onto the prop's grafted node path
 * (writePropClip) as `clips/props/<mount>/<clip>.glb`; `animator.json` lists every state with
 * its motion, the state it hands over to on exit time, and the clip each prop plays in it.
 */
/**
 * The state Character Info opens in: the client's way into the overview from no other page,
 * the first name of CHAR_INFO_TO_OVERVIEW_STATE_NAME (`_global/charinfo_animator.json`,
 * UIConst.lua: `FromOveview`, the client's spelling), which plays the overview entrance and
 * hands over to the overview idle on exit time.
 */
function entryState(srcRoot, states) {
  const file = path.join(srcRoot, '_global', 'charinfo_animator.json');
  const name = JSON.parse(fs.readFileSync(file, 'utf8')).constants
    ?.CHAR_INFO_TO_OVERVIEW_STATE_NAME?.[0];
  if (!name) throw new Error(`${file}: no CHAR_INFO_TO_OVERVIEW_STATE_NAME`);
  const matches = states.filter((state) => state.path.endsWith(`.${name}`));
  if (matches.length > 1) {
    throw new Error(`states ${matches.map((state) => state.path).join(', ')} all end in ${name}`);
  }
  return matches[0]?.path;
}

async function convertAnimator(log, actor, actorDir, attachments, layout, outDir, workDir) {
  const animators = readAnimators(actorDir);
  const model = animators.find((animator) => animator.host === 'model');
  const propsDir = path.join(outDir, 'clips', PROP_CLIPS);
  resetDir(propsDir);
  fs.rmSync(path.join(outDir, ANIMATOR_FILE), { force: true });
  if (!model) {
    log.warn(`[animator] ${actor}: no Animator on the model, no states; props stay at rest`);
    if (layout) writeAttachmentLayout(outDir, layout, attachments.weapon);
    return true;
  }
  const reach = await characterReach(path.join(outDir, `${actor}.glb`), outDir);
  const modelGlbPath = path.join(outDir, `${actor}.glb`);
  let ok = true;
  // Per mount with an Animator: its state machine and the clips baked for it, by clip name
  const props = [];

  for (const [mountIndex, mount] of (attachments?.mounts ?? []).entries()) {
    // A weapon socket has no prefab: the weapon is the library's (convertWeaponLibrary)
    if (mount.kind === 'weapon') continue;
    const animator = animators.find((candidate) => candidate.mount === mount.name);
    if (!animator) continue;
    const mountPath = layout[mountIndex].path;
    const wanted = new Set(animator.states.map((state) => state.clip).filter(Boolean));
    const { clips: delivered } = readAttachmentClips(attachments, mount);
    const clips = delivered.filter((clip) => wanted.has(clip.name));
    const lacking = [...wanted].filter((name) => !delivered.some((clip) => clip.name === name));
    if (lacking.length > 0) {
      log.warn(
        `[animator] ${actor}/${mount.name}: states name clips not delivered: ${lacking.join(', ')}`,
      );
    }
    const attachment = attachments.prepared.get(mount.file);
    const bakeDir = path.join(workDir, 'clips', mount.name);
    const outClipsDir = path.join(propsDir, mount.name);
    resetDir(bakeDir);
    fs.mkdirSync(outClipsDir, { recursive: true });
    const meshTargets = await readMeshTargets(attachment.glbPath, attachment.fbx);
    const baker = await clipBaker();
    const context = await baker.context({
      modelGlbPath: attachment.glbPath,
      bindPose: attachment.bindPose,
      // The prefab's paths are the grafted mount's below its root node
      reach: new Map(
        [...reach]
          .filter(([nodePath]) => nodePath.startsWith(`${mountPath}/`))
          .map(([nodePath, value]) => [nodePath.slice(mountPath.length + 1), value]),
      ),
      meshTargets,
    });
    const results = await Promise.allSettled(
      clips.map((clip) =>
        baker.bake(context, { clip, outClipsDir: bakeDir, label: `${actor}/${mount.name}` }),
      ),
    );
    baker.release(context);
    const baked = new Set();
    for (const [i, result] of results.entries()) {
      if (result.status === 'rejected') {
        ok = false;
        log.error(
          `[animator] ${actor}/${clips[i].name}: FAILED ${result.reason?.message ?? result.reason}`,
        );
        continue;
      }
      for (const { level, text } of result.value.lines) log[level](text);
      if (!result.value.row) continue;
      await writePropClip(
        path.join(bakeDir, `${clips[i].name}.glb`),
        mountPath,
        modelGlbPath,
        path.join(outClipsDir, `${clips[i].name}.glb`),
        `${PROP_CLIPS}/${mount.name}/${clips[i].name}`,
      );
      baked.add(clips[i].name);
    }
    props.push({ mount: mount.name, animator, baked });
  }

  const states = model.states
    .filter((state) => state.clip !== null)
    .map((state) => {
      // The state Unity moves on to once the motion has played: the first transition with an
      // exit time and no condition (an entrance into its idle)
      const exit = state.transitions.find(
        (transition) =>
          transition.hasExitTime && transition.conditions.length === 0 && transition.destination,
      );
      return {
        path: state.fullPath,
        clip: state.clip,
        loop: state.loop,
        speed: state.speed,
        ...(exit
          ? {
              next: {
                state: exit.destination,
                exitTime: exit.exitTime,
                duration: exit.duration,
                fixedDuration: exit.fixedDuration,
                offset: exit.offset,
              },
            }
          : {}),
        props: props.flatMap(({ mount, animator, baked }) => {
          const own = animator.states.find((candidate) => candidate.fullPath === state.fullPath);
          if (!own) {
            // Unity leaves an Animator without the state in the state it was in
            log.warn(
              `[animator] ${actor}/${mount}: no state ${state.fullPath}, the prop keeps its own`,
            );
            return [];
          }
          const clip = own.clip !== null && baked.has(own.clip) ? own.clip : null;
          return [
            {
              mount,
              clip: clip && `${PROP_CLIPS}/${mount}/${clip}`,
              loop: own.loop,
              speed: own.speed,
            },
          ];
        }),
      };
    });
  const entry = entryState(path.dirname(actorDir), states);
  if (!entry) log.warn(`[animator] ${actor}: no Character Info entrance state`);
  fs.writeFileSync(
    path.join(outDir, ANIMATOR_FILE),
    JSON.stringify(
      { schemaVersion: 1, entry: entry ?? null, parameters: model.parameters, states },
      null,
      2,
    ),
  );
  log.log(
    `[animator] ${actor}: ${states.length} states, ${props.length} animated props, ` +
      `${props.reduce((sum, prop) => sum + prop.baked.size, 0)} prop clips`,
  );
  if (layout) writeAttachmentLayout(outDir, layout, attachments.weapon);
  return ok;
}

// The Animator identifies a parameter by Animator.StringToHash(name) = CRC32, which is what a
// clip's curves carry; the name alone would have to be known to the clip's converter too.
function hideOf(hideCurve) {
  return { hideCurve, hideHash: hideCurve === null ? null : zlib.crc32(hideCurve) };
}

// attachments.json (read by packages/hgrp/src/prefabs/character.ts; type in formats/attachments.ts): per grafted mount, where it sits and
// what hides it; and the weapon slot — the type, the default weapon and where each copy of it
// mounts — which the engine fills with any weapon of that type from the library (_weapons/).
function writeAttachmentLayout(outDir, layout, weaponBlock) {
  const mounts = layout.flatMap((mount) =>
    mount.kind === 'weapon'
      ? []
      : [{ name: mount.name, kind: mount.kind, path: mount.path, ...hideOf(mount.hideCurve) }],
  );
  const sockets = layout.filter((mount) => mount.kind === 'weapon');
  let weapon;
  if (weaponBlock && sockets.length > 0) {
    const hides = new Set(sockets.map((mount) => mount.hideCurve));
    if (hides.size !== 1) throw new Error(`weapon sockets disagree on their hide parameter`);
    weapon = {
      type: weaponBlock.type,
      default: weaponBlock.default,
      signature: weaponBlock.signature,
      ...hideOf(sockets[0].hideCurve),
      sockets: sockets.map((mount) => ({ path: mount.socketPath, socket: mount.socket })),
    };
  }
  fs.writeFileSync(
    path.join(outDir, ATTACHMENTS_FILE),
    JSON.stringify({ mounts, ...(weapon ? { weapon } : {}) }, null, 2),
  );
}

// The world model's own weapons (the export's `worldWeapon` attachment rows): minghe's horse,
// typhoea's bow. Each lives in `<actor>/world/<name>/`, a model of its own the engine carries on
// the character (world/index.json says where and when).
const WORLD_FOLDER = 'world';

// Animator condition modes (UnityEditor.Animations.AnimatorConditionMode), as the export names them
const CONDITION_MODES = new Set(['If', 'IfNot', 'Greater', 'Less', 'Equals', 'NotEqual']);

/**
 * The world weapons of a character (README "World weapons"): each prefab through the prefab step
 * into `world/<name>/<name>.glb` (origin at its Unity root, behind the row's `localTransform`), its
 * materials verbatim as `world/<name>/preset.json` (their textures are the character's, copied
 * with its folder), the clips its own Animator's base layer plays baked on the prefab into
 * `world/<name>/clips/<clip>.glb`, and `world/index.json`: per weapon, the skills' weapon index,
 * the MountPoints it sits on in the WeaponComponent's Idle and Fight states, whether it shows in
 * each, and its Animator (parameters, the base layer's states and transitions, AnyState's
 * first), which the skills drive through CharWeaponAnimationAction. A mount on another weapon
 * (`mountToWeapon`) has no counterpart yet and is written as null. Returns whether every weapon
 * converted.
 */
async function convertWorldWeapons(log, actor, actorDir, outDir, workDir) {
  const worldDir = path.join(outDir, WORLD_FOLDER);
  fs.rmSync(worldDir, { recursive: true, force: true });
  const attachments = readAttachmentManifest(actorDir);
  const rows = (attachments?.worldMounts ?? []).filter(
    (row) => row.kind === 'worldWeapon' && row.file,
  );
  if (rows.length === 0) return true;
  const animators = readAnimators(actorDir);
  const scratch = path.join(workDir, WORLD_FOLDER);
  resetDir(scratch);
  let ok = true;
  const weapons = [];
  const models = new Map();
  for (const row of rows) {
    try {
      // Several weapon slots may carry one model: it is built once
      let built = models.get(row.name);
      if (!built) {
        const dir = path.join(worldDir, row.name);
        const clipsDir = path.join(dir, 'clips');
        fs.mkdirSync(clipsDir, { recursive: true });
        const prepared = await preparePrefab(
          log,
          path.join(attachments.dir, row.file),
          path.join(scratch, `${row.name}.glb`),
        );
        const glbPath = path.join(dir, `${row.name}.glb`);
        await writeWeaponModel(prepared, row.localTransform, glbPath);
        const set = readJson(path.join(attachments.dir, row.preset));
        fs.writeFileSync(
          path.join(dir, 'preset.json'),
          JSON.stringify(
            { schemaVersion: set.schemaVersion, character: row.name, materials: set.materials },
            null,
            2,
          ),
        );

        const animator = animators.find(
          (candidate) => candidate.host === 'worldWeapon' && candidate.mount === row.name,
        );
        const states = (animator?.states ?? []).filter((state) => state.layer === 0);
        const wanted = new Set(states.map((state) => state.clip).filter(Boolean));
        const { clips: delivered } = readAttachmentClips(attachments, row);
        const clips = delivered.filter((clip) => wanted.has(clip.name));
        const lacking = [...wanted].filter((name) => !delivered.some((clip) => clip.name === name));
        if (lacking.length > 0) {
          log.warn(
            `[world] ${actor}/${row.name}: states name clips not delivered: ${lacking.join(', ')}`,
          );
        }
        const baker = await clipBaker();
        const context = await baker.context({
          modelGlbPath: prepared.glbPath,
          bindPose: prepared.bindPose,
          reach: await readJointReach(prepared.glbPath),
          meshTargets: await readMeshTargets(prepared.glbPath, prepared.fbx),
        });
        const results = await Promise.allSettled(
          clips.map((clip) =>
            baker.bake(context, { clip, outClipsDir: clipsDir, label: `${actor}/${row.name}` }),
          ),
        );
        baker.release(context);
        const baked = new Set();
        for (const [i, result] of results.entries()) {
          if (result.status === 'rejected') {
            ok = false;
            log.error(
              `[world] ${actor}/${row.name}/${clips[i].name}: FAILED ${result.reason?.message ?? result.reason}`,
            );
            continue;
          }
          for (const { level, text } of result.value.lines) log[level](text);
          if (result.value.row) baked.add(clips[i].name);
        }
        await compressModel(glbPath);

        const transitionOf = (from, transition) => {
          for (const condition of transition.conditions) {
            if (!CONDITION_MODES.has(condition.mode)) {
              throw new Error(`${row.name}: Animator condition mode ${condition.mode}`);
            }
          }
          return {
            from,
            to: transition.destination,
            conditions: transition.conditions,
            ...(transition.hasExitTime ? { exitTime: transition.exitTime } : {}),
            duration: transition.duration,
            fixedDuration: transition.fixedDuration,
            offset: transition.offset,
          };
        };
        const transitions = animator
          ? [
              ...animator.anyState
                .filter((transition) => transition.layer === 0 && transition.destination)
                .map((transition) => transitionOf('*', transition)),
              ...states.flatMap((state) =>
                state.transitions
                  .filter((transition) => transition.destination)
                  .map((transition) => transitionOf(state.fullPath, transition)),
              ),
            ]
          : [];
        built = { animator, states, baked, transitions };
        models.set(row.name, built);
      }
      const { animator, states, baked, transitions } = built;
      const world = row.world;
      // A node of the world model only (the converted glb is the Character Info model's) is
      // carried below the model root at its prefab default: `fromRoot`, the column-major
      // chain from the root's Unity frame, which the root's MountPoint socket precedes
      const mountOf = (target) => {
        if (target.mountToWeapon) return null;
        const mount = { mountPoint: target.mountPointName, node: target.path ?? null };
        if (target.model !== 'postmodel') return mount;
        if (target.attachTo !== 'Root') {
          throw new Error(`${row.name}: world-model mount below ${target.attachTo}`);
        }
        const fromRoot = mat4.create();
        for (const link of target.chain) {
          mat4.multiply(fromRoot, fromRoot, unityLocalToFbx(link.localTransform));
        }
        return { ...mount, fromRoot: [...fromRoot] };
      };
      weapons.push({
        name: row.name,
        weaponIndex: world.weaponIndex,
        show: { idle: world.showWhenIdle, fight: world.showWhenFight },
        mount: { idle: mountOf(world.idle), fight: mountOf(world.fight) },
        model: `${row.name}/${row.name}.glb`,
        preset: `${row.name}/preset.json`,
        animator: animator
          ? {
              entry: animator.defaultState,
              parameters: animator.parameters,
              states: states.map((state) => ({
                path: state.fullPath,
                clip:
                  state.clip !== null && baked.has(state.clip)
                    ? `${row.name}/clips/${state.clip}.glb`
                    : null,
                clipName: state.clip,
                loop: state.loop,
                speed: state.speed,
              })),
              transitions,
            }
          : null,
      });
      log.log(
        `[world] ${actor}/${row.name}: weapon ${world.weaponIndex}, ${states.length} states, ` +
          `${baked.size} clips`,
      );
    } catch (error) {
      ok = false;
      log.error(`[world] ${actor}/${row.name}: ${error instanceof Error ? error.message : error}`);
    }
  }
  fs.rmSync(scratch, { recursive: true, force: true });
  fs.writeFileSync(
    path.join(worldDir, 'index.json'),
    JSON.stringify({ schemaVersion: 1, weapons }, null, 2),
  );
  return ok;
}

const WEAPONS_FOLDER = '_weapons';
const VFX_FOLDER = '_vfx';

/**
 * The weapon library (the export's `_weapons/`, every equippable weapon once): each weapon
 * model through the prefab step into `_weapons/<model>/<model>.glb` (origin at the socket:
 * writeWeaponModel), its materials as `preset.json` under the model's own namespace (one set
 * however many characters mount it), the textures every preset references once in
 * `_weapons/textures/`, and `index.json`: weapon id -> type, rarity, names, model, the
 * characters it is the signature weapon of. Weapons of one type fit the same sockets, so the
 * engine offers any of them to a character of that type.
 */
const REFINED_FILE = 'refined.json';

// Unity's lod1..3 renderers are dropped with their meshes (convert-fbx.py keeps lod0 only)
const DROPPED_LOD = /_lod[1-9]$/;

/**
 * A weapon's max-refinement variant (the export's `<model>_refined.json`): the same model with
 * other materials on some renderers and, on a few weapons, an effect subtree swapped. Written
 * beside the model as `refined.json` — per glb node, which material becomes which; the nodes
 * the variant hides; the materials it adds, in the preset's schema — which the engine applies
 * to the model's document when it loads the variant (AssetLoader `edits`). Nodes are named
 * as in the FBX, but Blender lifts a skinned mesh out of `Mesh_all/lod0/` to the scene root,
 * so they are found by name, which is unique in these prefabs. Added effect subtrees (the
 * `_vfx` format) and moved nodes are not applied: the engine draws no effects yet, and the
 * only moves are a pistol muzzle's few millimetres.
 */
async function writeRefinedVariant(srcDir, refined, glbPath, outPath) {
  const edits = JSON.parse(fs.readFileSync(path.join(srcDir, refined.file), 'utf8'));
  const set = JSON.parse(fs.readFileSync(path.join(srcDir, refined.preset), 'utf8'));
  const doc = await createModelIO(ALL_EXTENSIONS).read(glbPath);
  const byName = new Map();
  for (const node of doc.getRoot().listNodes()) {
    const name = node.getName();
    if (byName.has(name)) throw new Error(`${glbPath}: node name ${name} is not unique`);
    byName.set(name, node);
  }
  const nodeOf = (nodePath) => {
    const name = nodePath.split('/').pop();
    if (!byName.has(name)) throw new Error(`${refined.file}: no node ${name} in ${glbPath}`);
    return name;
  };
  const materials = {};
  const used = new Set();
  for (const [nodePath, { base, refined: next }] of Object.entries(edits.materials)) {
    const name = nodePath.split('/').pop();
    if (DROPPED_LOD.test(name)) continue;
    const swaps = {};
    base.forEach((slots, renderer) =>
      slots.forEach((from, slot) => {
        const to = next[renderer][slot];
        if (from !== to) swaps[from] = to;
      }),
    );
    if (Object.keys(swaps).length === 0) continue;
    materials[nodeOf(nodePath)] = swaps;
    for (const to of Object.values(swaps)) used.add(to);
  }
  const removedNodes = edits.removedNodes.map(nodeOf);
  // `active`: the nodes whose m_IsActive differs between the base and the refined prefab
  const switchedOn = [];
  for (const [nodePath, { refined: on }] of Object.entries(edits.active ?? {})) {
    if (DROPPED_LOD.test(nodePath.split('/').pop())) continue;
    if (on) switchedOn.push(nodePath);
    else removedNodes.push(nodeOf(nodePath));
  }
  const variantMaterials = {};
  for (const name of used) {
    // DefaultHGMaterial is the effect meshes' placeholder, default-filled like on the model
    if (set.materials[name]) variantMaterials[name] = set.materials[name];
  }
  fs.writeFileSync(
    outPath,
    JSON.stringify({ materials, removedNodes, preset: { materials: variantMaterials } }, null, 2),
  );
  const skipped = [
    ...edits.addedNodes.map((added) => `added ${added.node}`),
    ...switchedOn.map((node) => `switched on ${node}`),
    ...Object.keys(edits.transforms).map((node) => `moved ${node}`),
    ...edits.addedComponents.map((added) => `component ${added.type} on ${added.node}`),
    ...edits.removedComponents.map((removed) => `removed ${removed.type} on ${removed.node}`),
  ];
  return { materials: variantMaterials, skipped };
}

async function convertWeaponLibrary(log) {
  const srcDir = path.join(src, WEAPONS_FOLDER);
  const indexPath = path.join(srcDir, 'index.json');
  if (!fs.existsSync(indexPath)) {
    log.warn(`[weapons] no ${indexPath}: the weapon library is not converted`);
    return true;
  }
  const index = JSON.parse(fs.readFileSync(indexPath, 'utf8'));
  const outDir = path.join(out, WEAPONS_FOLDER);
  resetDir(outDir);
  const workDir = path.join(outDir, '.prefabs');
  resetDir(workDir);
  const textures = new Set();
  let ok = true;
  await forEachConcurrent(Object.entries(index.models), jobs, async ([model, row]) => {
    try {
      const prepared = await preparePrefab(
        log,
        path.join(srcDir, row.file),
        path.join(workDir, `${model}.glb`),
      );
      const dir = path.join(outDir, model);
      fs.mkdirSync(dir, { recursive: true });
      await writeWeaponModel(prepared, row.localTransform, path.join(dir, `${model}.glb`));
      const set = JSON.parse(fs.readFileSync(path.join(srcDir, row.preset), 'utf8'));
      const preset = {
        schemaVersion: set.schemaVersion,
        character: model,
        materials: set.materials,
      };
      fs.writeFileSync(path.join(dir, 'preset.json'), JSON.stringify(preset, null, 2));
      for (const material of Object.values(set.materials)) {
        for (const file of Object.values(material.textures)) textures.add(file);
      }
      if (row.refined) {
        const refined = await writeRefinedVariant(
          srcDir,
          row.refined,
          path.join(dir, `${model}.glb`),
          path.join(dir, REFINED_FILE),
        );
        for (const material of Object.values(refined.materials)) {
          for (const file of Object.values(material.textures)) textures.add(file);
        }
        if (refined.skipped.length > 0) {
          log.warn(`[weapons] ${model} refined: not applied: ${refined.skipped.join(', ')}`);
        }
      }
      await compressModel(path.join(dir, `${model}.glb`));
    } catch (error) {
      ok = false;
      log.error(`[weapons] ${model}: ${error instanceof Error ? error.message : error}`);
    }
  });
  copyTextures(
    path.join(srcDir, index.textures),
    path.join(outDir, 'textures'),
    [...textures].sort(),
  );
  await compressFolder(log, path.join(outDir, 'textures'), weaponPresets());
  const weapons = Object.fromEntries(
    Object.entries(index.weapons).map(([id, weapon]) => [
      id,
      {
        type: weapon.type,
        rarity: weapon.rarity,
        name: weapon.name,
        model: weapon.model,
        signatureOf: weapon.signatureOf ?? [],
      },
    ]),
  );
  fs.writeFileSync(path.join(outDir, 'index.json'), JSON.stringify({ weapons }, null, 2));
  fs.rmSync(workDir, { recursive: true, force: true });
  log.log(
    `[weapons] ${Object.keys(index.models).length} models, ${Object.keys(weapons).length} weapons, ` +
      `${textures.size} textures -> ${outDir}`,
  );
  return ok;
}

// One character, start to end; returns whether it converted cleanly
async function convertActor(actor, log) {
  const actorDir = path.join(src, actor);
  const outDir = path.join(out, actor);
  const glbPath = path.join(outDir, `${actor}.glb`);
  const texDir = path.join(outDir, 'textures');
  log.log(`\n=== ${actor} ===`);

  try {
    const { fbx, kind } = findActorFbx(actorDir, actor);
    const materials = readExportMaterials(actorDir, kind);
    // Scratch space for the attachments' own glbs and clips, inside the output folder (never
    // published: no asset kind matches it) and removed once the character is done
    const workDir = path.join(outDir, '.attachments');

    if (presetOnly) {
      await writePreset(log, materials, texDir, glbPath, outDir, readAttachmentManifest(actorDir));
      await compressFolder(log, texDir, actorPresets(outDir));
      // The preset can add the fur layers to the model
      await compressModel(glbPath);
      return true;
    }
    if (clipsOnly) {
      let ok = await convertActorClips(log, actor, actorDir, glbPath, fbx, outDir);
      const layoutPath = path.join(outDir, ATTACHMENTS_FILE);
      const attachments = await prepareAttachments(log, actorDir, workDir);
      const layout =
        attachments && fs.existsSync(layoutPath)
          ? layoutRows(attachments, JSON.parse(fs.readFileSync(layoutPath, 'utf8')))
          : undefined;
      ok =
        (await convertAnimator(
          log,
          actor,
          actorDir,
          layout && attachments,
          layout,
          outDir,
          workDir,
        )) && ok;
      fs.rmSync(workDir, { recursive: true, force: true });
      return ok;
    }
    if (lightingOnly) {
      await writeLighting(log, actorDir, { fbx, kind }, glbPath, outDir);
      return true;
    }

    log.log(
      `[convert] fbx: ${fbx} (${Object.keys(materials.exported.materials).length} materials in the export)`,
    );
    resetDir(outDir);

    const blenderError = await runBlender(fbx, glbPath, log);
    if (blenderError !== undefined) {
      log.error(`[convert] blender failed for ${actor}:\n${blenderError}`);
      return false;
    }
    for (const line of await alignBindFrames(glbPath, fbx)) log.log(`[skins] ${line}`);
    for (const line of await slotUvSets(glbPath)) log.log(`[uv] ${line}`);

    const { copied, converted } = copyTextures(path.join(actorDir, 'textures'), texDir);
    log.log(`[convert] copied ${copied} textures (${converted} TGA-mislabeled, converted to PNG)`);

    // The attachments join the model before anything reads it: the preset joins their
    // materials. The clips are baked on the model without them (skeletonModelOf), which finds
    // the mounts in attachments.json — written here, and again once their clips are merged.
    const attachments = await prepareAttachments(log, actorDir, workDir);
    const layout = attachments
      ? await graftAttachments(
          glbPath,
          await readBindPose(fbx, glbPath),
          attachments,
          attachments.prepared,
          log,
        )
      : undefined;
    if (layout) writeAttachmentLayout(outDir, layout, attachments.weapon);
    // Before the textures are compressed: their presets sample the character's folder
    const worldOk = await convertWorldWeapons(log, actor, actorDir, outDir, workDir);

    await writePreset(log, materials, texDir, glbPath, outDir, attachments);
    await compressFolder(log, texDir, actorPresets(outDir));

    await writeLighting(log, actorDir, { fbx, kind }, glbPath, outDir);

    let ok = worldOk;
    const problems = await verifyGlb(glbPath, log);
    if (problems.length > 0) {
      log.error(`[verify] FAILED:\n  ${problems.join('\n  ')}`);
      ok = false;
    } else {
      log.log('[verify] OK');
    }

    ok = (await convertActorClips(log, actor, actorDir, glbPath, fbx, outDir)) && ok;
    ok = (await convertAnimator(log, actor, actorDir, attachments, layout, outDir, workDir)) && ok;
    fs.rmSync(workDir, { recursive: true, force: true });
    // Last: every step above reads the model's geometry as floats
    await compressModel(glbPath);
    return ok;
  } catch (error) {
    log.error(`[convert] ${actor}: ${error instanceof Error ? error.message : error}`);
    return false;
  }
}

async function compressVfxTextures() {
  const texDir = path.join(out, VFX_FOLDER, 'textures');
  if (!fs.existsSync(texDir)) return;
  const log = createLog();
  log.log('\n=== _vfx ===');
  const { presets, keep } = vfxPresets();
  await compressFolder(log, texDir, presets, keep);
  log.flush();
}

// The KTX2 copies alone, against folders already converted
if (texturesOnly) {
  await compressVfxTextures();
  if (fs.existsSync(path.join(out, VFX_FOLDER))) packVfxLibrary(out);
  const log = createLog();
  if (chars.length === 0 && fs.existsSync(path.join(out, WEAPONS_FOLDER))) {
    log.log('\n=== _weapons ===');
    await compressFolder(log, path.join(out, WEAPONS_FOLDER, 'textures'), weaponPresets());
  }
  for (const actor of actors) {
    if (!fs.existsSync(path.join(out, actor, 'preset.json'))) continue;
    log.log(`\n=== ${actor} ===`);
    await compressFolder(
      log,
      path.join(out, actor, 'textures'),
      actorPresets(path.join(out, actor)),
    );
  }
  log.flush();
  if (clipBakerStarted) await (await clipBakerStarted).destroy();
  process.exit(0);
}

// The weapon library belongs to no actor: a full run (or --weapons-only) rebuilds it, before
// the actors, whose clips size the weapon sockets from it (characterReach)
if (
  weaponsOnly ||
  (!presetOnly && !lightingOnly && !clipsOnly && !vfxOnly && !battleOnly && chars.length === 0)
) {
  const log = createLog();
  failed = !(await convertWeaponLibrary(log)) || failed;
  log.flush();
}

// Actors run `jobs` at a time — enough to keep the clip pool fed while others are in Blender
const t0 = Date.now();
await forEachConcurrent(actors, jobs, async (actor) => {
  const log = createLog();
  failed = !(await convertActor(actor, log)) || failed;
  log.flush();
});

// The shared sets are baked on their own actors' rigs and do not belong to any --chars
// selection; a filtered run leaves them alone.
if (!weaponsOnly && !presetOnly && !lightingOnly && !vfxOnly && !battleOnly && chars.length === 0) {
  const commonOk = await convertCommonClips(src, out);
  failed = failed || !commonOk;
}

// The world side (skills, mount points, gameplay settings), written into the actor folders a
// full run has just rebuilt; its mount points are placed on the glbs converted there
if (battleOnly || (!weaponsOnly && !presetOnly && !lightingOnly && !clipsOnly && !vfxOnly)) {
  if (fs.existsSync(path.join(src, '_global', 'battleEnums.json'))) {
    await cookBattle({ src, out, chars });
  } else console.log('\n[battle] no _global/battleEnums.json in the export, world data skipped');
}

// The weather data is global, like the shared clip sets: a filtered run leaves it alone
if (
  !weaponsOnly &&
  !presetOnly &&
  !lightingOnly &&
  !clipsOnly &&
  !vfxOnly &&
  !battleOnly &&
  chars.length === 0
) {
  if (fs.existsSync(path.join(src, '_global', 'rain', 'waterInteract.json')))
    cookWeather({ src, out });
  else console.log('\n[weather] no _global/rain/ in the export, weather data skipped');
  if (hasSquadUI) cookRoster({ src, out });
  else console.log('\n[roster] no _global/ui/ in the export, names and portraits skipped');
}

// The effects come last: a full run rebuilds the actor folders their triggers (vfx.json) are
// written into. A --chars run cooks those actors' triggers and the effects they use.
if (vfxOnly || (!weaponsOnly && !presetOnly && !lightingOnly && !clipsOnly && !battleOnly)) {
  if (fs.existsSync(path.join(src, '_vfx', 'index.json'))) await cookVfx({ src, out, chars });
  else console.log('\n[vfx] no _vfx/index.json in the export, effects skipped');
}

// The effect library's textures compressed once every effect's preset is written, before the
// presets go into the packs
if (vfxOnly || (!weaponsOnly && !presetOnly && !lightingOnly && !clipsOnly && !battleOnly)) {
  await compressVfxTextures();
}

// The published form of the effect library: packs by the folders naming the effects, so after
// anything that writes effects or the files naming them (triggers, battle timelines, weapons)
if (!presetOnly && !lightingOnly && !clipsOnly) packVfxLibrary(out);

console.log(
  `\n[convert] ${actors.length} actors in ${((Date.now() - t0) / 1000).toFixed(0)}s with ${jobs} jobs` +
    (failed ? ' — FAILED, see above' : ''),
);
if (clipBakerStarted) await (await clipBakerStarted).destroy();
process.exit(failed ? 1 : 0);
