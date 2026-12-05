// The cameras a controlled character's skills take over the view with (AnimatedCameraAction):
// the camera actions on the timelines of the skills its actions cast, with the tracks
// `HGRPBattle.cameras` names (scripts/hgrp/skill-cameras.mjs), become its SkillCameraComponent,
// which SkillCameraSystem plays while the follow camera follows it. A key the export names no
// clip for, or an inherit type the viewer cannot stand for, is left out and counted.
import type {
  SkillCameraAction,
  SkillCameraMount,
  SkillCameraTrack,
  SkillCameraYawInherit,
} from '@ecs/components/rendering/camera/SkillCameraComponent';
import type { HGRPBattle, HGRPSkillAction } from './battleData';
import type { HGRPStageCharacter } from './characters';

export const HGRP_CAMERA_TRACK_SCHEMA_VERSION = 1;

/** `<actor>/cameras/<clip>.json` */
export interface HGRPCameraTrack {
  schemaVersion: typeof HGRP_CAMERA_TRACK_SCHEMA_VERSION;
  clip: string;
  sampleRate: number;
  frameCount: number;
  position: number[];
  rotation: number[];
  fov: number[] | null;
}

export interface HGRPSkillCameras {
  bySkill: Map<string, SkillCameraAction[]>;
  mount: SkillCameraMount;
}

type CameraAction = Extract<HGRPSkillAction, { kind: 'camera' }>;

// AnimatedCameraAction.horizontalInheritType (AnimatedCameraController._FitLevelCameraParam)
function yawInherit(data: Record<string, unknown>): SkillCameraYawInherit | undefined {
  switch (data.horizontalInheritType) {
    case 0:
      return { kind: 'previous' };
    case 1:
      return { kind: 'animated' };
    case 2:
      return { kind: 'custom', degrees: Number(data.outRelativeHorizontalAngle ?? 0) };
    default:
      return undefined;
  }
}

async function loadTrack(url: string): Promise<SkillCameraTrack> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`[hgrp] ${url}: HTTP ${response.status}`);
  const file = (await response.json()) as HGRPCameraTrack;
  if (file.schemaVersion !== HGRP_CAMERA_TRACK_SCHEMA_VERSION) {
    throw new Error(`[hgrp] ${file.clip}: camera track schema ${file.schemaVersion}, expected 1`);
  }
  return {
    sampleRate: file.sampleRate,
    frameCount: file.frameCount,
    position: Float32Array.from(file.position),
    rotation: Float32Array.from(file.rotation),
    fov: file.fov ? Float32Array.from(file.fov) : null,
  };
}

/**
 * The camera actions of `skillIds`' timelines, their tracks loaded, on the frame `mount` gives
 * (the character root's, which the clips are authored in). Never rejects: a track that fails
 * to load is logged and its actions left out.
 */
export async function loadHGRPSkillCameras(
  character: HGRPStageCharacter,
  battle: HGRPBattle,
  skillIds: Iterable<string>,
  mount: SkillCameraMount,
): Promise<HGRPSkillCameras> {
  const skips = new Map<string, number>();
  const skip = (reason: string) => skips.set(reason, (skips.get(reason) ?? 0) + 1);
  const tracks = new Map<string, Promise<SkillCameraTrack | undefined>>();
  const trackOf = (path: string) => {
    let pending = tracks.get(path);
    if (!pending) {
      const url = character.source.skillCameraUrls[path];
      pending = url
        ? loadTrack(url).catch((error: unknown) => {
            console.error(`[hgrp] ${character.label}: skill camera ${path} failed to load`, error);
            return undefined;
          })
        : Promise.resolve(undefined);
      tracks.set(path, pending);
    }
    return pending;
  };

  const bySkill = new Map<string, SkillCameraAction[]>();
  await Promise.all(
    [...new Set(skillIds)].map(async (skillId) => {
      const skill = battle.skills[skillId];
      if (!skill) return;
      const read = await Promise.all(
        skill.actions
          .filter((action): action is CameraAction & typeof action => action.kind === 'camera')
          .map(async (action): Promise<SkillCameraAction | undefined> => {
            const camera = battle.cameras[action.key];
            if (!camera) return void skip(`camera key ${action.key} names no clip`);
            const yaw = yawInherit(action.data);
            if (!yaw)
              return void skip(`horizontalInheritType ${action.data.horizontalInheritType}`);
            const track = await trackOf(camera.track);
            if (!track) return void skip(`track ${camera.track} not published`);
            const { data } = action;
            return {
              start: action.start / skill.frameRate,
              duration: Number(data.duration),
              easeOut: data.easeOut ? Math.max(0, Number(data.easeOutTime)) : 0,
              followPosition: !!data.followPosition,
              followRotation: !!data.followRotation,
              yaw,
              track,
            };
          }),
      );
      const actions = read.filter((action) => action !== undefined);
      if (actions.length > 0) bySkill.set(skillId, actions);
    }),
  );
  if (skips.size > 0) {
    console.log(`[hgrp] ${character.label}: skill cameras left out —`, Object.fromEntries(skips));
  }
  return { bySkill, mount };
}
