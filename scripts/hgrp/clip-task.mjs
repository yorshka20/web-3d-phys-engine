/**
 * One clip of a folder baked onto its character (convert.mjs convertClips): the clip's own
 * inputs read — its FBX, its humanoid sidecar, the face clip it plays with, its Animator
 * parameter curves — and `<outClipsDir>/<clip>.glb` written. A piscina worker's entry: every
 * clip is independent of the others, so the driver runs them on a worker pool. The arguments
 * are structured-cloned into the worker, so they carry data (the bind pose, the parsed Avatar,
 * the face rig's ctrl table), never documents.
 *
 * Returns the clip's index.json row and its log lines; throws when the clip cannot be baked.
 */

import fs from 'node:fs';
import path from 'node:path';
import { writeClipGlb, writeCurvesClipGlb } from './clip-glb.mjs';
import { facialClipFileFor, readFacialClip } from './facial.mjs';
import { readClipCurves, readHumanoidSidecar } from './humanoid.mjs';

export default async function bakeClip({
  clip,
  modelGlbPath,
  bindPose,
  reach,
  outClipsDir,
  label,
  rig,
  face,
  meshTargets,
}) {
  const lines = [];
  const humanoid = clip.sidecar
    ? { rig, sidecar: readHumanoidSidecar(JSON.parse(fs.readFileSync(clip.sidecar, 'utf8'))) }
    : undefined;
  const faceFile = face && facialClipFileFor(face.actorDir, face.actor, clip.name);
  const facial = faceFile ? readFacialClip(faceFile, face.ctrls) : undefined;
  if (facial?.unknown.length) {
    lines.push({
      level: 'warn',
      text: `[facial] ${clip.name}: ctrls not on the rig, dropped: ${facial.unknown.join(', ')}`,
    });
  }
  const curves =
    clip.curves && fs.existsSync(clip.curves)
      ? readClipCurves(JSON.parse(fs.readFileSync(clip.curves, 'utf8')))
      : undefined;
  const outPath = path.join(outClipsDir, `${clip.name}.glb`);
  // A clip that moves no bone is its curves file alone
  const report = clip.fbx
    ? await writeClipGlb(modelGlbPath, bindPose, clip.fbx, outPath, {
        name: clip.name,
        animatorName: clip.animator,
        humanoid,
        facial,
        curves,
        reach,
        meshTargets,
        events: clip.events,
        reference: clip.reference && JSON.parse(fs.readFileSync(clip.reference, 'utf8')),
      })
    : await writeCurvesClipGlb(modelGlbPath, outPath, {
        name: clip.name,
        curves,
        meshTargets,
        events: clip.events,
      });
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
