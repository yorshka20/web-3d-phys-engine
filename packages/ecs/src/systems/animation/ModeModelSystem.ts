import { CombatModeComponent } from '../../components/combat/CombatModeComponent';
import { ModeModelsComponent } from '../../components/rendering/ModeModelsComponent';
import { MeshRenderComponent } from '../../components/rendering/render/MeshRenderComponent';
import { SystemPriorities } from '../../constants/systemPriorities';
import { System } from '../../core/ecs/System';

/**
 * Draws each character with the model of the combat mode on (ModeModelsComponent): that model
 * shows, the character's body hides; with none on, or once the character is out of combat (no
 * CombatModeComponent), its own body is back.
 */
export class ModeModelSystem extends System {
  constructor() {
    super('ModeModelSystem', SystemPriorities.ANIMATION_DRIVEN, 'render');
  }

  update(): void {
    for (const entity of this.world.getEntitiesWithComponents([
      ModeModelsComponent,
      MeshRenderComponent,
    ])) {
      const looks = entity.getComponent<ModeModelsComponent>(ModeModelsComponent.componentName);
      const active = entity.tryGetComponent(CombatModeComponent)?.active ?? [];
      let replaced = false;
      for (const { mode, entity: id } of looks.models) {
        const on = active.some((m) => m.mode.id === mode);
        replaced ||= on;
        const render = this.world.getEntityById(id)?.tryGetComponent(MeshRenderComponent);
        if (render) render.visible = on;
      }
      const body = entity.getComponent<MeshRenderComponent>(MeshRenderComponent.componentName);
      for (const instance of looks.body) body.setInstanceVisible(instance, !replaced);
    }
  }
}
