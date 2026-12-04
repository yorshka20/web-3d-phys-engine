/**
 * The facial layer (kb learnings animation-pipeline「脸部层数据：格式与求值规则」): compiles the
 * export's face rig (`<actor>/facial/facemorph_avatar.json`, a `SkeletalMorph` MonoBehaviour)
 * and the default emotion into the engine's `facial.json`, and samples Unity AnimationCurves
 * (face clips, the blink) into dense per-frame weights.
 *
 * A controller (ctrl) is a set of per-bone offsets from the rig's rest pose; a face pose is the
 * rest pose plus the weighted sum of the active ctrls' offsets: position and scale add, the
 * rotation adds in Euler space (degrees) and is composed X first (qZ·qY·qX). Positions are
 * Unity's, so x is negated into the FBX's local terms; the Euler values already are in them (the
 * rest pose composed this way is the model FBX's node defaults, the prefab's own pose, to a few
 * millimetres and degrees). The glb's local frames are not the FBX's wherever Blender re-framed
 * a node, and its rest is the meshes' bind, not the prefab's pose (dapan's head bones: 20° and
 * 4 cm apart), so the engine takes the pose through each bone's frame change (writeFacialJson).
 */

import fs from 'node:fs';
import path from 'node:path';

export const FACIAL_SAMPLE_RATE = 60;

// SkeletalMorphMappingData.partType -> the region a face clip / an emotion pose groups it under
const REGIONS = { 1: 'eyeR', 2: 'eyeL', 4: 'browR', 8: 'browL', 16: 'mouth', 32: 'shader' };
// The face clip / emotion pose field each region's curves live in
const CLIP_FIELDS = {
  browCurveL: 'browL',
  browCurveR: 'browR',
  eyeCurveL: 'eyeL',
  eyeCurveR: 'eyeR',
  mouthCurve: 'mouth',
  otherCurve: 'other',
};
const POSE_FIELDS = {
  browValueL: 'browL',
  browValueR: 'browR',
  eyeValueL: 'eyeL',
  eyeValueR: 'eyeR',
  mouthValue: 'mouth',
  otherValue: 'other',
};

// The rig's managed-reference ids are 64-bit integers; JSON.parse rounds them to doubles and
// distinct ids collide, silently mapping a ctrl to another ctrl's data. Read them as strings.
function readRigJson(file) {
  return JSON.parse(fs.readFileSync(file, 'utf8').replace(/"rid":\s*(-?\d+)/g, '"rid":"$1"'));
}

// Animator / SkeletalMorph name hash: signed CRC32 of the UTF-8 name
const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
export function nameHash(name) {
  let crc = 0xffffffff;
  for (const byte of Buffer.from(name, 'utf8')) crc = CRC_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) | 0;
}

const v3 = (v) => [v.x, v.y, v.z];
const unityPosition = (v) => [-v.x, v.y, v.z];

/**
 * The rig as the engine reads it: bones by glb node name with their rest pose, and every ctrl
 * with its region and per-bone offsets (`[bone, tx, ty, tz, ex, ey, ez, sx, sy, sz]`). Throws
 * when a face bone is not a node of the model.
 */
export function compileFacialRig(rigFile, glbNodeNames) {
  const rig = readRigJson(rigFile);
  const refs = new Map(rig.references.RefIds.map((r) => [r.rid, r.data]));
  const data = rig.data;
  const missing = data.allBoneNames.filter((name) => !glbNodeNames.has(name));
  if (missing.length > 0) {
    throw new Error(`face rig names ${missing.length} bones the model lacks (first ${missing[0]})`);
  }
  const boneOfHash = new Map(data.allBoneNames.map((name, i) => [nameHash(name), i]));
  const bones = data.allBoneNames.map((name, i) => {
    const rest = data.basePoseConfig[i];
    if (rest.boneNameHash !== nameHash(name)) {
      throw new Error(`basePoseConfig[${i}] is not ${name}`);
    }
    return { node: name, t: unityPosition(rest.position), e: v3(rest.rotation), s: v3(rest.scale) };
  });
  const blendShapeOfHash = new Map(
    (data.blendShapeNames ?? []).map((name) => [nameHash(name), name]),
  );
  const ctrls = {};
  data.morphMappingNames.forEach((name, i) => {
    const mapping = refs.get(data.morphMappingCfgs[i].rid);
    if (!mapping) throw new Error(`ctrl ${name}: mapping ${data.morphMappingCfgs[i].rid} missing`);
    if (mapping.nameHash !== nameHash(name)) throw new Error(`ctrl ${name}: hash mismatch`);
    const offsets = (mapping.bones ?? []).map((b) => {
      const bone = boneOfHash.get(b.boneNameHash);
      if (bone === undefined)
        throw new Error(`ctrl ${name}: bone hash ${b.boneNameHash} not in the rig`);
      return [bone, ...unityPosition(b.position), ...v3(b.rotation), ...v3(b.scale)];
    });
    const entry = { region: REGIONS[mapping.partType] ?? 'other', bones: offsets };
    const shapes = (mapping.blendShapes ?? [])
      .map((s) => ({ target: blendShapeOfHash.get(s.blendShapeNameHash), maxWeight: s.maxWeight }))
      .filter((s) => s.target);
    if (shapes.length > 0) entry.blendShapes = shapes;
    if (mapping.shaderParam) entry.shaderParam = refs.get(mapping.shaderParam.rid)?._paramName;
    ctrls[name] = entry;
  });
  return { name: rig.m_Name, disableBlink: Boolean(rig.disableBlink), bones, ctrls };
}

// Unity AnimationCurve, non-weighted tangents (every key of the export is weightedMode 0),
// ClampForever outside the keys (the only wrap mode the export uses)
export function evaluateUnityCurve(keys, time) {
  if (keys.length === 0) return 0;
  if (time <= keys[0].time) return keys[0].value;
  const last = keys[keys.length - 1];
  if (time >= last.time) return last.value;
  let i = 0;
  while (keys[i + 1].time < time) i++;
  const a = keys[i];
  const b = keys[i + 1];
  const dt = b.time - a.time;
  if (!Number.isFinite(a.outTangent) || !Number.isFinite(b.inTangent)) return a.value;
  const s = (time - a.time) / dt;
  const s2 = s * s;
  const s3 = s2 * s;
  return (
    (2 * s3 - 3 * s2 + 1) * a.value +
    (s3 - 2 * s2 + s) * a.outTangent * dt +
    (-2 * s3 + 3 * s2) * b.value +
    (s3 - s2) * b.inTangent * dt
  );
}

function sampleCurve(keys, duration) {
  const frames = Math.max(2, Math.round(duration * FACIAL_SAMPLE_RATE) + 1);
  const out = new Float32Array(frames);
  for (let f = 0; f < frames; f++)
    out[f] = evaluateUnityCurve(keys, Math.min(f / FACIAL_SAMPLE_RATE, duration));
  return out;
}

/**
 * A face animation json sampled at FACIAL_SAMPLE_RATE: `curves` ctrl name -> weights per frame,
 * plus the flags that say how it combines with the emotion pose and the auto-blink. Curves for
 * ctrls the rig lacks are dropped and listed in `unknown`.
 */
export function readFacialClip(file, ctrls) {
  const json = JSON.parse(fs.readFileSync(file, 'utf8'));
  const duration = json.duration;
  const curves = {};
  const unknown = [];
  for (const field of Object.keys(CLIP_FIELDS)) {
    for (const entry of json[field] ?? []) {
      if (!ctrls[entry.ctrlName]) {
        unknown.push(entry.ctrlName);
        continue;
      }
      curves[entry.ctrlName] = sampleCurve(entry.curve.keys, duration);
    }
  }
  return {
    name: json.name,
    duration,
    sampleRate: FACIAL_SAMPLE_RATE,
    additive: Boolean(json.isAdditiveClip),
    override: Boolean(json.isOverride),
    pauseAutoBlink: Boolean(json.isPauseAutoBlink),
    curves,
    unknown,
  };
}

// The emotion's pose as ctrl -> weight
function readPose(pose) {
  const weights = {};
  for (const field of Object.keys(POSE_FIELDS)) {
    for (const entry of pose[field] ?? []) weights[entry._ctrlName] = entry._value;
  }
  return weights;
}

/**
 * The emotion a character rests in and the blink it schedules, from `_global/facial`. Client
 * paths name the blink clip; its file sits in `_global/facial/anim/` under the same base name.
 */
export function readEmotion(globalFacialDir, emotionName, ctrls) {
  const json = JSON.parse(
    fs.readFileSync(
      path.join(globalFacialDir, 'emotion', `data_facialmorph_emotion_${emotionName}.json`),
      'utf8',
    ),
  );
  const pose = readPose(json.pose);
  const unknownPose = Object.keys(pose).filter((c) => !ctrls[c]);
  for (const c of unknownPose) delete pose[c];
  let blink;
  if (json.blinkAnimationJsonPath) {
    const clip = readFacialClip(
      path.join(globalFacialDir, 'anim', path.basename(json.blinkAnimationJsonPath)),
      ctrls,
    );
    blink = {
      interval: json.blinkInterval,
      intervalRandomRange: json.blinkIntervalRandomRange,
      speed: json.blinkSpeed,
      clip: clip.name,
      duration: clip.duration,
      sampleRate: FACIAL_SAMPLE_RATE,
      curves: Object.fromEntries(
        Object.entries(clip.curves).map(([c, v]) => [c, Array.from(v, round6)]),
      ),
      unknown: clip.unknown,
    };
  }
  return { name: emotionName, pose, unknownPose, blink };
}

const round6 = (x) => Math.round(x * 1e6) / 1e6;

/** The face clip a character's body clip `A_actor_<actor>_<suffix>` plays with, if any. */
export function facialClipFileFor(actorDir, actor, clipName) {
  const prefix = `A_actor_${actor}_`;
  if (!clipName.startsWith(prefix)) return undefined;
  const file = path.join(actorDir, 'facial', 'anim', `${clipName.slice(prefix.length)}.json`);
  return fs.existsSync(file) ? file : undefined;
}

// The emotion every character rests in: the client's default `idlea` (eye / brow / mouth
// `normal`, blink_02 every 3–4 s). Which emotion Character Info selects is not in the export.
export const DEFAULT_EMOTION = 'idlea';

// A bindFrame as facial.json carries it, [qx, qy, qz, qw, tx, ty, tz], or undefined for the
// identity
function frameEntry({ rotation, translation }) {
  const q = rotation[3] < 0 ? rotation.map((v) => -v) : [...rotation];
  const entry = [...q, ...translation].map(round6);
  const identity = entry.every((v, i) => Math.abs(v - (i === 3 ? 1 : 0)) < 1e-6);
  return identity ? undefined : entry;
}

/**
 * Write `<outDir>/facial.json` for a character with a face rig; returns a one-line report, or
 * undefined when the character has none. `nodeFrames(name)` gives a face bone's and its parent's
 * FBX -> glb frame change (clip-glb.mjs bindFrame): the rig's pose is in the FBX's local terms,
 * the engine writes it into the glb's as parentFrame⁻¹ · pose · frame, like a clip's channels.
 */
export function writeFacialJson(actorDir, globalFacialDir, glbNodeNames, nodeFrames, outDir) {
  const rigFile = path.join(actorDir, 'facial', 'facemorph_avatar.json');
  if (!fs.existsSync(rigFile)) return undefined;
  const rig = compileFacialRig(rigFile, glbNodeNames);
  const emotion = readEmotion(globalFacialDir, DEFAULT_EMOTION, rig.ctrls);
  const round = (a) => a.map(round6);
  const out = {
    schemaVersion: 2,
    rig: rig.name,
    disableBlink: rig.disableBlink,
    bones: rig.bones.map((b) => {
      const { frame, parentFrame } = nodeFrames(b.node);
      return {
        node: b.node,
        t: round(b.t),
        e: round(b.e),
        s: round(b.s),
        frame: frameEntry(frame),
        parentFrame: frameEntry(parentFrame),
      };
    }),
    ctrls: Object.fromEntries(
      Object.entries(rig.ctrls).map(([name, c]) => [name, { ...c, bones: c.bones.map(round) }]),
    ),
    emotion: {
      name: emotion.name,
      pose: emotion.pose,
      blink: emotion.blink && { ...emotion.blink, unknown: undefined },
    },
  };
  fs.writeFileSync(path.join(outDir, 'facial.json'), JSON.stringify(out));
  const dropped = [...emotion.unknownPose, ...(emotion.blink?.unknown ?? [])];
  return (
    `${rig.bones.length} bones, ${Object.keys(rig.ctrls).length} ctrls, emotion ${emotion.name}` +
    (emotion.blink
      ? `, blink ${emotion.blink.clip} every ${emotion.blink.interval}±${emotion.blink.intervalRandomRange}s`
      : '') +
    (dropped.length ? ` (ctrls not on this rig, dropped: ${dropped.join(', ')})` : '')
  );
}
