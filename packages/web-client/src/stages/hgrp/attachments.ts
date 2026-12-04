import { SkeletonComponent } from '@ecs/components/rendering/SkeletonComponent';
import { WebGPU3DRenderComponent } from '@ecs/components/rendering/render/WebGPU3DRenderComponent';
import { SystemPriorities } from '@ecs/constants/systemPriorities';
import { System } from '@ecs/core/ecs/System';
import { WeaponDisplayClip, weaponDrawn } from '@ecs/systems/animation/weaponDisplayState';
import { sampleClipParameter } from '@renderer/assets/clipParameters';
import { clipTimeAt } from '@renderer/assets/clipPose';
import { GLTFAnimation, GLTFModel } from '@renderer/assets/GltfModel';
import { assetRegistry } from '@renderer/webGPU/core/AssetRegistry';

import { isHGRPAnimatorClip } from './animatorStates';
import { hgrpStage, HGRPStageMount, hgrpOnStage } from './characters';
import {
  hgrpWeaponTransitions,
  playHGRPWeaponTransitions,
  updateHGRPDisplayEffects,
} from './displayEffects';
import { updateHGRPWeaponEffects } from './weaponEffects';

// The client's rule for a mounted item (CharUIModelMono._UpdateDecoItemVisibilityByCurveValue,
// per the export's README): it shows while its Animator parameter is below 0.1. Every clip may
// carry the parameters, which SkeletalAnimationSystem samples into SkeletonComponent.parameters
// each frame; a clip that does not drive one leaves it absent.
const HIDE_THRESHOLD = 0.1;

// The client's clip naming: `A_actor_<actor>_battle_*` are combat clips
const BATTLE_CLIP = /_battle_/;
// The formation / team screen's idle clips (`A_actor_<actor>_uiteam_idle_*`)
const TEAM_CLIP = /_uiteam_/;

/**
 * Whether a prop is drawn this frame. The client loads the decos and the static weapon only in
 * Character Info (CharUIModelMono), so they show only while the clip plays as a state of the
 * character's own Animator, and there under the client's rule: while its hide parameter is
 * below 0.1, where a clip that does not drive it leaves it at the controller's default, 0.
 */
function mountVisible(
  mount: HGRPStageMount,
  skeleton: SkeletonComponent,
  characterInfo: boolean,
): boolean {
  if (!characterInfo) return false;
  const hide = mount.hideHash === null ? undefined : skeleton.parameters.get(mount.hideHash);
  return (hide ?? 0) < HIDE_THRESHOLD;
}

// The weapon follows the client's state machine over the clip's WeaponHide
// (weaponDisplayState.ts): shown once the parameter falls to 0.01, and still drawn for the
// display config's disappear duration after it rises, while its disappear effect plays. Its
// Character Info clips (`ui_*`, 813 of 863) all carry WeaponHide. A clip that does not drive it
// is the viewer's to decide: in a world clip the display config's showWhenFight puts it in the
// combat clips, and the relax and interaction clips play with empty hands (laevat's ice cream is
// eaten without the sword) — inferred from the clip set. The team screen's clips count as not
// driving it and show the weapon (see weaponDisplayClip).
function undrivenWeaponVisible(clipName: string | undefined): boolean {
  return clipName !== undefined && (BATTLE_CLIP.test(clipName) || TEAM_CLIP.test(clipName));
}

// The clip's WeaponHide as the weapon's state machine reads it. The team screen shows the
// weapon (the display config's showWhenIdle) whatever WeaponHide its clips carry: every
// character's `uiteam_idle_*` holds WeaponHide at 1 throughout, a curve the Character Info
// clips share, while the hands grip as on the weapon page and the user confirmed laevat holds
// her sword there. Inferred, not read from client code: those clips count as not driving it.
function weaponDisplayClip(
  clip: GLTFAnimation,
  skeleton: SkeletonComponent,
  hideHash: number,
): WeaponDisplayClip {
  const team = TEAM_CLIP.test(clip.name ?? '');
  return {
    clip,
    elapsed: skeleton.elapsed,
    weaponHide: (played) =>
      team
        ? undefined
        : sampleClipParameter(clip.parameters, hideHash, clipTimeAt(clip, played, skeleton.loop)),
    undriven: undrivenWeaponVisible(clip.name),
  };
}

/**
 * Shows and hides the props mounted on each character on stage and the weapon entities it
 * carries, after the animation step (which samples the clip's parameters) and before
 * extraction.
 */
export class HGRPAttachmentSystem extends System {
  constructor() {
    super('HGRPAttachmentSystem', SystemPriorities.ANIMATION_DRIVEN, 'render');
  }

  update(): void {
    updateHGRPDisplayEffects(this.world);
    for (const character of hgrpStage.characters) {
      const entity = character.entity;
      if (!entity) continue;
      const render = entity.getComponent<WebGPU3DRenderComponent>(
        WebGPU3DRenderComponent.componentName,
      );
      const skeleton = entity.getComponent<SkeletonComponent>(SkeletonComponent.componentName);
      if (!render || !skeleton) continue;
      const model = assetRegistry.getAssetDescriptor<'gltf'>(character.assetId)?.rawData as
        | GLTFModel
        | undefined;
      const clipName = model?.animations?.[skeleton.clipIndex]?.name;
      const characterInfo = clipName !== undefined && isHGRPAnimatorClip(character, clipName);
      const own = character.mounts.map((mount) => mountVisible(mount, skeleton, characterInfo));
      // A hidden host hides what it carries
      const shown = (index: number | undefined): boolean => {
        for (let host = index; host !== undefined; host = character.mounts[host].host) {
          if (!own[host]) return false;
        }
        return true;
      };
      character.mounts.forEach((mount, index) => {
        for (const instance of mount.instances) render.setInstanceVisible(instance, shown(index));
      });

      const slot = character.weapon;
      if (!slot) continue;
      const clip = model?.animations?.[skeleton.clipIndex];
      const transitions = hgrpWeaponTransitions(character);
      let wanted = undrivenWeaponVisible(clipName);
      if (clip) {
        const { restarted, events } = slot.display.update(
          weaponDisplayClip(clip, skeleton, slot.hideHash),
          transitions?.weaponDisappear.duration ?? 0,
        );
        playHGRPWeaponTransitions(character, slot.display.time, restarted, events);
        if (slot.display.driven) wanted = weaponDrawn(slot.display.state);
      }
      // Drawn only once the socket has a pose to place it on
      const weapon =
        hgrpOnStage(character) && skeleton.initialized && character.weaponVisible && wanted;
      const drawn = slot.sockets.map((socket) => weapon && shown(socket.host));
      slot.entities.forEach((weaponEntity, index) => {
        weaponEntity
          .getComponent<WebGPU3DRenderComponent>(WebGPU3DRenderComponent.componentName)
          ?.setVisible(drawn[index]);
      });
      updateHGRPWeaponEffects(this.world, slot, drawn);
    }
  }
}
