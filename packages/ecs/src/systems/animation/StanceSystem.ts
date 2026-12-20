import type { GLTFModel } from '@renderer/assets/GltfModel';
import { SkeletonComponent } from '../../components/rendering/SkeletonComponent';
import { StanceComponent } from '../../components/rendering/StanceComponent';
import { SystemPriorities } from '../../constants/systemPriorities';
import { System } from '../../core/ecs/System';
import type { WardrobeStance } from '../../wardrobe/outfit';
import { resolveGLTFModel } from './skeletonModel';
import { bindStance, type Standing, standPose } from './standing';

/**
 * Stands the skeletons that have a stance in it (StanceComponent): turns the named joints from
 * where the animation and its layers left them, lowers the root joint and keeps the feet on the
 * ground the clip has them on (standing.ts), before they are planted on the world's and the pose
 * is composed. A turn is taken in the joint's own frame, so it goes with the joint through every
 * clip.
 *
 * A joint that is turned back on a turned one, the toes on their foot, keeps of its clip's
 * motion the bend about the axis of its turn alone. On a heel the foot stands nearly upright, and
 * a clip turns it over planted toes by twisting the toes against it, about the vertical. On a
 * foot laid flat that axis leans with the foot, and the same twist rolls the toes onto their
 * side; a flat foot bends at the toes one way only.
 */
export class StanceSystem extends System {
  // By the stance worn, which is its item's and no entity's: what it is on each model
  private readonly bound = new WeakMap<WardrobeStance, WeakMap<GLTFModel, Standing>>();

  constructor() {
    super('StanceSystem', SystemPriorities.STANCE, 'render');
  }

  update(): void {
    for (const entity of this.world.getEntitiesWithComponents([
      StanceComponent,
      SkeletonComponent,
    ])) {
      const skeleton = entity.getComponent<SkeletonComponent>(SkeletonComponent.componentName);
      const model = resolveGLTFModel(entity);
      if (!skeleton.initialized || !model?.nodes) continue;
      const { stance } = entity.getComponent<StanceComponent>(StanceComponent.componentName);
      standPose(
        {
          translations: skeleton.translations!,
          rotations: skeleton.rotations!,
          scales: skeleton.scales!,
        },
        this.bind(stance, model),
      );
    }
  }

  private bind(stance: WardrobeStance, model: GLTFModel): Standing {
    let models = this.bound.get(stance);
    if (!models) this.bound.set(stance, (models = new WeakMap()));
    let standing = models.get(model);
    if (!standing)
      models.set(model, (standing = bindStance(model.nodes!, model.skins ?? [], stance)));
    return standing;
  }
}
