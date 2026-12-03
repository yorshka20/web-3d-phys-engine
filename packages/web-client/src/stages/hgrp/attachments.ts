import { SkeletonComponent } from '@ecs/components/rendering/SkeletonComponent';
import { WebGPU3DRenderComponent } from '@ecs/components/rendering/render/WebGPU3DRenderComponent';
import { SystemPriorities } from '@ecs/constants/systemPriorities';
import { System } from '@ecs/core/ecs/System';
import { WeaponDisplayClip, weaponDrawn } from '@ecs/systems/animation/weaponDisplayState';
import { sampleClipParameter } from '@renderer/assets/clipParameters';
import { clipTimeAt } from '@renderer/assets/clipPose';
import { GLTFAnimation, GLTFModel } from '@renderer/assets/GltfModel';
import { assetRegistry } from '@renderer/webGPU/core/AssetRegistry';

import { hgrpStage, HGRPStageMount } from './characters';
import { hgrpWeaponTransitions, updateHGRPDisplayEffects } from './displayEffects';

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
 * Whether a prop is drawn this frame. Its parameter decides wherever a clip drives it; a clip
 * that does not is one of the world's (or a character whose clips never drive it), whose own
 * rule the export lacks:
 * - a staticWeapon (ardelia's staff, the held props of the funnel users) stays away: the
 *   Character Info clips (`ui_*`, all of which drive StaticWeaponHide) show it only on the
 *   weapon page, and the combat clips park its socket well off the hand (ardelia's
 *   `battle_loop`: 62 cm), so no world clip holds it — except the team screen's clips, where it
 *   is held;
 * - a deco is shown, except one whose rest pose none of its own clips starts or ends on
 *   (`restPosed` false: laevat's ice cream at full size on the floor, ardelia's sheep standing
 *   at her feet), which shows only while a clip carrying its animation plays — that rest pose
 *   is no frame the game shows. The props carried at rest (lizhiyan's funnel holders) settle
 *   on it exactly.
 * Both rules are inferred from the clips, not from client code.
 */
function mountVisible(
  mount: HGRPStageMount,
  skeleton: SkeletonComponent,
  clipName: string | undefined,
): boolean {
  const hide = mount.hideHash === null ? undefined : skeleton.parameters.get(mount.hideHash);
  // A clip that drives the parameter is the game's own word, even where the prop's animation
  // for that clip did not survive the export (typhoea's bow on her weapon page)
  if (hide !== undefined) return hide < HIDE_THRESHOLD;
  // The team screen holds it like the weapon (ardelia's team clips drive no hide parameter at
  // all, and she holds her staff there — user-confirmed); elsewhere a clip without the
  // parameter is a world clip, where it is not held
  if (mount.kind === 'staticWeapon') return clipName !== undefined && TEAM_CLIP.test(clipName);
  if (!mount.restPosed) {
    return clipName !== undefined && mount.clips.has(clipName);
  }
  return true;
}

// The weapon follows the client's state machine over the clip's WeaponHide
// (weaponDisplayState.ts): shown once the parameter falls to 0.01, and still drawn for the
// display config's disappear duration after it rises, while its disappear effect plays. Its
// Character Info clips (`ui_*`, 813 of 863) all carry WeaponHide. A clip that does not drive it
// is the viewer's to decide: in a world clip the display config's showWhenFight puts it in the
// combat clips, and the relax and interaction clips play with empty hands (laevat's ice cream is
// eaten without the sword) — inferred from the clip set.
function undrivenWeaponVisible(clipName: string | undefined): boolean {
  return clipName !== undefined && BATTLE_CLIP.test(clipName);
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
    undriven: team || undrivenWeaponVisible(clip.name),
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
      const own = character.mounts.map((mount) => mountVisible(mount, skeleton, clipName));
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
        slot.display.update(
          weaponDisplayClip(clip, skeleton, slot.hideHash),
          transitions?.weaponDisappear.duration ?? 0,
        );
        if (slot.display.driven) wanted = weaponDrawn(slot.display.state);
      }
      // Drawn only once the socket has a pose to place it on
      const weapon = character.visible && skeleton.initialized && character.weaponVisible && wanted;
      slot.entities.forEach((weaponEntity, index) => {
        weaponEntity
          .getComponent<WebGPU3DRenderComponent>(WebGPU3DRenderComponent.componentName)
          ?.setVisible(weapon && shown(slot.sockets[index].host));
      });
    }
  }
}
