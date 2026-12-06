/**
 * The cameras a character's skills take over the view with (AnimatedCameraAction): the clips its
 * template's `skillCameraConfig` names, by key, cooked into tracks the engine samples
 *
 *   <actor>/cameras/<clip>.json   HGRPCameraTrack (packages/web-client/src/stages/hgrp/skillCamera.ts)
 *
 * The client samples such a clip onto the skill camera prefab's root (AnimatedCameraController
 * .LateTick: AnimationClip.SampleAnimation at the action's play time), the root parented under
 * a node that follows the character's root: the clip's root position and rotation are the
 * camera's pose in the character's frame, its `Camera.field of view` the vertical FOV. The
 * export carries those as per-frame values (`.curves.json` `transformCurves` on path "",
 * `otherCurves`); they are converted to the engine's frame the way every Unity transform is
 * (attachments.mjs unityLocalToFbx: X mirrored), so the engine places the camera with the
 * character's world matrix alone.
 *
 * Which clip a key names comes from the export (`clipName` beside the clip's PathID); a key it
 * does not name is left out and counted, never matched by clip name.
 */
import fs from 'node:fs';
import path from 'node:path';

export const CAMERA_TRACK_SCHEMA_VERSION = 1;
const CAMERA_DIR = 'cameras';

function readJson(file) {
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

// The root's curve of `attribute`, checked to be per-frame values of the expected width
function rootCurve(curves, attribute, components) {
  const curve = curves.transformCurves?.find((c) => c.pathName === '' && c.attribute === attribute);
  if (!curve) return undefined;
  if (curve.components !== components || curve.values.length !== components * curves.frameCount) {
    throw new Error(`${curves.name}: root ${attribute} is not ${components} values per frame`);
  }
  return curve.values;
}

export function cookCameraTrack(curves) {
  const position = rootCurve(curves, 'position', 3);
  const rotation = rootCurve(curves, 'rotation', 4);
  if (!position || !rotation) throw new Error(`${curves.name}: no root position and rotation`);
  // The Camera sits on the prefab root, and a Unity camera's view is built from its position
  // and rotation alone: a root scale curve (wolfgd's ult camera) changes nothing it shows.
  const others = curves.transformCurves.filter(
    (c) =>
      !(
        c.pathName === '' &&
        (c.attribute === 'position' || c.attribute === 'rotation' || c.attribute === 'scale')
      ),
  );
  if (others.length > 0) {
    throw new Error(
      `${curves.name}: transform curves the camera does not play: ` +
        others.map((c) => `${c.pathName || '<root>'}.${c.attribute}`).join(', '),
    );
  }
  const fov = curves.otherCurves?.find(
    (c) => c.pathName === '' && c.typeID === 'Camera' && c.attributeName === 'field of view',
  );
  for (let f = 0; f < curves.frameCount; f++) {
    position[f * 3] = -position[f * 3];
    rotation[f * 4 + 1] = -rotation[f * 4 + 1];
    rotation[f * 4 + 2] = -rotation[f * 4 + 2];
  }
  return {
    schemaVersion: CAMERA_TRACK_SCHEMA_VERSION,
    clip: curves.name,
    sampleRate: curves.sampleRate,
    frameCount: curves.frameCount,
    position,
    rotation,
    fov: fov ? fov.values : null,
  };
}

/**
 * Writes the tracks of `actor`'s skill cameras and returns key -> { clip, track } for its
 * battle.json, with the keys the export names no clip for.
 */
export function cookSkillCameras({ src, out, actor, template, resolve }) {
  const config = template.componentList
    ?.map((c) => c.skillCameraConfig)
    .find((c) => c?._keyData?.length);
  const cameras = {};
  const unresolved = [];
  if (!config) return { cameras, unresolved };
  const dir = path.join(out, actor, CAMERA_DIR);
  fs.rmSync(dir, { recursive: true, force: true });
  config._keyData.forEach((key, i) => {
    const { clipName: clip, clipDir } = config._valueData[i] ?? {};
    const located = resolve(clipDir, clip);
    const file = located?.row.curvesFile;
    if (!file) {
      unresolved.push(key);
      return;
    }
    const track = cookCameraTrack(readJson(path.join(src, located.folder, 'clips', file)));
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, `${clip}.json`), JSON.stringify(track));
    cameras[key] = { clip, track: `${CAMERA_DIR}/${clip}.json` };
  });
  return { cameras, unresolved };
}
