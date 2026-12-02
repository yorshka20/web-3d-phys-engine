import { Mesh3DComponent } from '../../components/physics/mesh/Mesh3DComponent';
import { SkeletonComponent } from '../../components/rendering/SkeletonComponent';
import { SystemPriorities } from '@ecs/constants/systemPriorities';
import { System } from '@ecs/core/ecs/System';
import { GLTFModel, GLTFNode } from '@renderer/assets/GltfModel';
import { mat4, quat, vec3 } from 'gl-matrix';
import { resolveGLTFModel } from './skeletonModel';

/**
 * Turns the local pose (SkeletalAnimationSystem, then the layers that edit it) into world
 * matrices and per-skin joint palettes.
 *
 * The palette (worldMatrix(joint) * inverseBindMatrix) is the whole output — the renderer
 * uploads it verbatim, and the shader's linear-blend skinning is the only other half.
 */
export class SkeletonPoseSystem extends System {
  private readonly scratchLocal = mat4.create();
  private readonly scratchTranslation = vec3.create();
  private readonly scratchRotation = quat.create();
  private readonly scratchScale = vec3.create();

  constructor() {
    super('SkeletonPoseSystem', SystemPriorities.SKELETON_POSE, 'render');
  }

  update(): void {
    const entities = this.world.getEntitiesWithComponents([SkeletonComponent, Mesh3DComponent]);
    for (const entity of entities) {
      const skeleton = entity.getComponent<SkeletonComponent>(SkeletonComponent.componentName);
      const model = resolveGLTFModel(entity);
      if (!skeleton?.initialized || !model?.nodes || !model.roots) {
        continue;
      }
      this.composeWorldMatrices(skeleton, model.nodes, model.roots);
      this.composePalettes(skeleton, model);
    }
  }

  /**
   * Compose local TRS down the hierarchy. Iterative depth-first from the scene roots — a
   * glTF node graph is a forest, and recursion depth on a 300-bone rig is not worth the
   * call frames.
   */
  private composeWorldMatrices(
    skeleton: SkeletonComponent,
    nodes: GLTFNode[],
    roots: number[],
  ): void {
    const world = skeleton.worldMatrices!;
    const stack: number[] = [...roots];
    const parents: (number | -1)[] = roots.map(() => -1);

    while (stack.length > 0) {
      const index = stack.pop()!;
      const parent = parents.pop()!;

      vec3.set(
        this.scratchTranslation,
        skeleton.translations![index * 3],
        skeleton.translations![index * 3 + 1],
        skeleton.translations![index * 3 + 2],
      );
      quat.set(
        this.scratchRotation,
        skeleton.rotations![index * 4],
        skeleton.rotations![index * 4 + 1],
        skeleton.rotations![index * 4 + 2],
        skeleton.rotations![index * 4 + 3],
      );
      vec3.set(
        this.scratchScale,
        skeleton.scales![index * 3],
        skeleton.scales![index * 3 + 1],
        skeleton.scales![index * 3 + 2],
      );
      mat4.fromRotationTranslationScale(
        this.scratchLocal,
        this.scratchRotation,
        this.scratchTranslation,
        this.scratchScale,
      );

      const target = world.subarray(index * 16, index * 16 + 16);
      if (parent < 0) {
        target.set(this.scratchLocal);
      } else {
        mat4.multiply(
          target as unknown as mat4,
          world.subarray(parent * 16, parent * 16 + 16) as unknown as mat4,
          this.scratchLocal,
        );
      }

      for (const child of nodes[index].children) {
        stack.push(child);
        parents.push(index);
      }
    }
  }

  private composePalettes(skeleton: SkeletonComponent, model: GLTFModel): void {
    const skins = model.skins ?? [];
    for (let s = 0; s < skins.length; s++) {
      const skin = skins[s];
      const palette = skeleton.palettes[s];
      for (let j = 0; j < skin.joints.length; j++) {
        mat4.multiply(
          palette.subarray(j * 16, j * 16 + 16) as unknown as mat4,
          skeleton.worldMatrices!.subarray(
            skin.joints[j] * 16,
            skin.joints[j] * 16 + 16,
          ) as unknown as mat4,
          skin.inverseBindMatrices.subarray(j * 16, j * 16 + 16) as unknown as mat4,
        );
      }
    }
  }
}
