/**
 * The clip bake's driver side: clips are baked by `tools/hgrp-cook`, a native process holding a
 * thread pool (the bake of clip-glb.mjs, ported so every output byte is the same — docs in the
 * crate). One process serves the whole conversion. What is read once per character — the bind
 * pose, the joints' reach, the skeleton document the clips are written on — is sent once as a
 * context; each clip is then one request naming its files, and its glb is written by the tool.
 *
 *   const baker = await startClipBaker();
 *   const context = await baker.context({ modelGlbPath, bindPose, reach, rig, face, meshTargets });
 *   const { row, lines } = await baker.bake(context, { clip, outClipsDir, label });
 *   baker.release(context);
 *
 * The same process encodes textures for the GPU (texture-compress.mjs):
 *
 *   const { width, height, bytes } = await baker.texture({ src, out, srgb });
 */

import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';
import { glbPathsBelow, skinBodyRoot, stripToSkeleton } from './clip-glb.mjs';
import { createClipIO } from './clip-io.mjs';
import { CLIP_FIELDS, FACIAL_SAMPLE_RATE } from './facial.mjs';
import { EXPECTED_INDEX, Humanoid, PARAMETER_NAMES } from './humanoid.mjs';

const CRATE = fileURLToPath(new URL('../../tools/hgrp-cook/', import.meta.url));
const BINARY = path.join(CRATE, 'target', 'release', 'hgrp-cook');

// The JSON pieces of the skeleton document every clip glb of a model starts from, as
// gltf-transform writes them: the tool emits accessors, buffer views and the animation around
// them. A model whose skeleton carries anything else would need the writer to place it, so it
// is refused rather than dropped.
const TEMPLATE_KEYS = new Set(['asset', 'buffers', 'nodes', 'scenes', 'scene']);

async function modelPayload(modelGlbPath) {
  const io = createClipIO();
  const doc = await io.read(modelGlbPath);
  const bodyRoot = skinBodyRoot(doc);
  stripToSkeleton(doc);
  const root = doc.getRoot();
  const tops = (root.getDefaultScene() ?? root.listScenes()[0])?.listChildren() ?? [];
  if (tops.length !== 1) {
    throw new Error(`expected one scene root on the model, found ${tops.length}`);
  }
  const nodes = root.listNodes();
  const index = new Map(nodes.map((node, i) => [node, i]));
  const { json } = await io.writeJSON(doc);
  const extra = Object.keys(json).filter((key) => !TEMPLATE_KEYS.has(key));
  if (extra.length > 0) throw new Error(`${modelGlbPath}: the skeleton keeps ${extra.join(', ')}`);
  if ((json.buffers ?? []).length > 1) throw new Error(`${modelGlbPath}: more than one buffer`);
  const bufferDef = json.buffers?.[0] ?? {};
  if (bufferDef.uri !== undefined || bufferDef.byteLength !== undefined) {
    throw new Error(`${modelGlbPath}: the skeleton's buffer still holds data`);
  }
  return {
    nodes: nodes.map((node) => ({
      name: node.getName(),
      translation: node.getTranslation(),
      rotation: node.getRotation(),
      scale: node.getScale(),
      children: node.listChildren().map((child) => index.get(child)),
    })),
    top: index.get(tops[0]),
    paths: [...glbPathsBelow(tops[0]).byNode].map(([node, nodePath]) => [
      index.get(node),
      nodePath,
    ]),
    bodyRoot: bodyRoot ? index.get(bodyRoot) : null,
    template: {
      asset: JSON.stringify(json.asset),
      bufferProps: JSON.stringify(bufferDef).slice(1, -1),
      nodes: JSON.stringify(json.nodes ?? []),
      scenes: json.scenes ? JSON.stringify(json.scenes) : undefined,
      scene: json.scene !== undefined ? JSON.stringify(json.scene) : undefined,
    },
  };
}

function buildTool() {
  try {
    execFileSync(
      'cargo',
      ['build', '--release', '--quiet', '--manifest-path', path.join(CRATE, 'Cargo.toml')],
      {
        stdio: 'inherit',
      },
    );
  } catch (error) {
    throw new Error(
      `building tools/hgrp-cook failed (${error.message}); the clip bake needs a Rust toolchain (rustup.rs)`,
    );
  }
}

/** Start the bake process; `threads` (default: every core) sizes its pool. */
export async function startClipBaker({ threads } = {}) {
  buildTool();
  const child = spawn(BINARY, [], {
    stdio: ['pipe', 'pipe', 'inherit'],
    env: { ...process.env, ...(threads ? { HGRP_COOK_THREADS: String(threads) } : {}) },
  });
  const pending = new Map();
  let nextId = 1;
  let exited;
  readline.createInterface({ input: child.stdout }).on('line', (line) => {
    const message = JSON.parse(line);
    const request = pending.get(message.id);
    if (!request) return;
    pending.delete(message.id);
    if (message.error !== undefined) request.reject(new Error(message.error));
    else request.resolve(message.report);
  });
  child.on('exit', (code, signal) => {
    exited = new Error(`hgrp-cook exited (${signal ?? code})`);
    for (const request of pending.values()) request.reject(exited);
    pending.clear();
  });
  const send = (message) => {
    if (exited) return Promise.reject(exited);
    const id = nextId++;
    return new Promise((resolve, reject) => {
      pending.set(id, { resolve, reject });
      child.stdin.write(`${JSON.stringify({ ...message, id })}\n`);
    });
  };
  await send({
    op: 'constants',
    muscles: Humanoid.MUSCLES,
    goals: Humanoid.HUMANOID_GOALS,
    expectedIndex: [...EXPECTED_INDEX],
    parameterNames: [...PARAMETER_NAMES],
    facialSampleRate: FACIAL_SAMPLE_RATE,
    facialClipFields: Object.keys(CLIP_FIELDS),
  });

  return {
    /**
     * A model to bake clips onto: `bindPose` is clip-glb.mjs readBindPose, `reach` readJointReach
     * (path -> metres), `rig` the folder's parsed Avatar (humanoid clips), `face` { actorDir,
     * actor, ctrls } (the face rig's controllers), `meshTargets` readMeshTargets.
     */
    async context({ modelGlbPath, bindPose, reach, rig, face, meshTargets }) {
      const model = await modelPayload(modelGlbPath);
      // send() numbers the request: the context is known by that id
      const id = nextId;
      await send({
        op: 'context',
        model,
        reach: [...reach],
        bindByPath: [...bindPose.byPath].map(([nodePath, m]) => [
          nodePath,
          m ? Array.from(m) : null,
        ]),
        rootWorld: Array.from(bindPose.rootWorld),
        avatar: rig?.name,
        face: face
          ? { actorDir: face.actorDir, actor: face.actor, ctrls: Object.keys(face.ctrls) }
          : null,
        meshTargets,
      });
      return id;
    },
    /** Bake one clip; resolves to its index.json row (undefined when it plays nothing) and log lines. */
    async bake(context, { clip, outClipsDir, label }) {
      const outPath = path.join(outClipsDir, `${clip.name}.glb`);
      const report = await send({
        op: 'bake',
        context,
        clip: {
          name: clip.name,
          fbx: clip.fbx,
          sidecar: clip.sidecar,
          curves: clip.curves,
          reference: clip.reference,
          animator: clip.animator,
          events: clip.events,
        },
        out: outPath,
      });
      return clipOutcome(clip, label, outPath, report);
    },
    /** Encode a PNG as a KTX2 file (UASTC + Zstd, with mips); `srgb` for color data. */
    texture({ src, out, srgb }) {
      return send({ op: 'texture', src, out, srgb });
    },
    release(context) {
      if (!exited) child.stdin.write(`${JSON.stringify({ op: 'release', context })}\n`);
    },
    async destroy() {
      if (exited) return;
      const done = new Promise((resolve) => child.on('exit', resolve));
      child.stdin.end();
      await done;
    },
  };
}

// A baked clip's index.json row and its log lines
function clipOutcome(clip, label, outPath, report) {
  const lines = [];
  if (report.unknownCtrls.length > 0) {
    lines.push({
      level: 'warn',
      text: `[facial] ${clip.name}: ctrls not on the rig, dropped: ${report.unknownCtrls.join(', ')}`,
    });
  }
  for (const note of report.notes ?? []) {
    lines.push({ level: 'log', text: `[clips] ${label}/${clip.name}: ${note}` });
  }
  // A gacha camera's clip drives only what the engine has no counterpart for
  if (report.curvesOnly && report.keys === 0) {
    fs.rmSync(outPath);
    lines.push({
      level: 'log',
      text: `[clips] ${label}/${clip.name}: drives nothing played, skipped`,
    });
    return { row: undefined, lines };
  }
  const drops =
    report.unmatched.length > 0
      ? ` (${report.unmatched.length} driven nodes not on the model, first ${report.unmatched[0]})`
      : '';
  lines.push({
    level: 'log',
    text:
      `[clips] ${label}/${clip.name}: ${report.duration.toFixed(2)}s @ ${report.fps} fps, ` +
      `${report.driven} joints${report.drivesBody ? '' : ' (overlay: body not driven)'}` +
      `${report.humanoid ? ' (humanoid)' : ''}${report.facial ? ' (face)' : ''}` +
      `${report.curvesOnly ? ' (curves only)' : ''}, ` +
      `${report.channels} channels, ${report.keys} keys${drops}`,
  });
  return {
    row: {
      name: clip.name,
      file: `${clip.name}.glb`,
      duration: Number(report.duration.toFixed(4)),
      fps: report.fps,
      joints: report.driven,
      drivesBody: report.drivesBody,
      humanoid: report.humanoid,
      facial: report.facial,
    },
    lines,
  };
}
