import { mat4 } from 'gl-matrix';
import { SkillWeaponComponent } from '../../components/combat/SkillWeaponComponent';
import { Transform3DComponent } from '../../components/physics/Transform3DComponent';
import { SkeletonComponent } from '../../components/rendering/SkeletonComponent';
import type { Entity } from '../../core/ecs/Entity';
import type { World } from '../../core/ecs/World';

/**
 * The world frame of mount point `point` of the weapon `index` that `host` carries
 * (SkillWeaponComponent): the weapon's pose at that point, its root for a point it lacks.
 * Undefined when the host carries no such weapon, or its pose is not composed yet.
 */
export function carriedWeaponFrame(
  world: World,
  host: Entity,
  index: number,
  point: string,
  out: mat4,
): mat4 | undefined {
  for (const entity of world.getEntitiesWithComponents([SkillWeaponComponent])) {
    const weapon = entity.getComponent<SkillWeaponComponent>(SkillWeaponComponent.componentName);
    if (weapon.host !== host.id || weapon.index !== index) continue;
    entity
      .getComponent<Transform3DComponent>(Transform3DComponent.componentName)
      .getWorldMatrix(out);
    const mount = weapon.points.get(point);
    if (!mount) return out;
    const skeleton = entity.tryGetComponent(SkeletonComponent);
    if (skeleton) {
      const pose = skeleton.worldMatrices;
      if (!pose) return undefined;
      mat4.multiply(out, out, pose.subarray(mount.node * 16, mount.node * 16 + 16));
    }
    return mat4.multiply(out, out, mount.local);
  }
  return undefined;
}
