import { JUMP_PARAM, KEY_CAST_PARAMS, SKILL_KEYS } from '@animation/locomotion/graph';
import { AttackComboComponent } from '../../components/combat/AttackComboComponent';
import {
  type CastHookAction,
  CastHooksComponent,
} from '../../components/combat/CastHooksComponent';
import { CombatModeComponent } from '../../components/combat/CombatModeComponent';
import { SkillCastComponent } from '../../components/combat/SkillCastComponent';
import { SkillSlotsComponent } from '../../components/combat/SkillSlotsComponent';
import { MoveIntentComponent } from '../../components/movement/MoveIntentComponent';
import { AnimGraphComponent } from '../../components/rendering/AnimGraphComponent';
import { SystemPriorities } from '../../constants/systemPriorities';
import { System } from '../../core/ecs/System';

/**
 * Keeps what a character's keys cast, before its graph takes this frame's asks: the casts it
 * reported run their hooks as their timelines reach them (CastHooksComponent: open and close
 * combat modes, change the keys' skills); modes and changes run out on their time. Each key
 * then casts its skill under the changes and the modes on — the graph is told which by the
 * key's KEY_CAST_PARAMS parameter, the combo which segment a fresh attack plays. A key whose
 * skill has nothing to play is a signal: asked within a window of the cast under way that
 * listens for it, the graph jumps along that cast's timeline (JUMP_PARAM); the ask is taken
 * either way.
 */
export class CombatModeSystem extends System {
  constructor() {
    super('CombatModeSystem', SystemPriorities.COMBAT_MODE, 'render');
  }

  update(deltaTime: number): void {
    for (const entity of this.world.getEntitiesWithComponents([SkillSlotsComponent])) {
      const slots = entity.getComponent<SkillSlotsComponent>(SkillSlotsComponent.componentName);
      const modes = entity.tryGetComponent(CombatModeComponent);
      const cast = entity.tryGetComponent(SkillCastComponent);
      const castNo = cast?.cast ?? 0;
      const skill = cast?.skill;

      if (modes) {
        modes.active = modes.active.filter((on) => (on.remaining -= deltaTime) > 0);
      }
      slots.expire(deltaTime, castNo, skill === undefined ? undefined : cast!.elapsed);
      const hooks = entity.tryGetComponent(CastHooksComponent);
      if (hooks) {
        if (hooks.seenCast !== castNo) {
          hooks.seenCast = castNo;
          hooks.reached = new Set();
        }
        for (const hook of skill === undefined ? [] : (hooks.bySkill.get(skill) ?? [])) {
          if (hooks.reached.has(hook) || hook.at > cast!.elapsed) continue;
          hooks.reached.add(hook);
          if (!cast!.skipped(hook.at)) run(hook.action, modes, slots, castNo);
        }
      }

      const mapped = modes?.keys;
      const combo = entity.tryGetComponent(AttackComboComponent);
      if (combo) {
        const attack = modes?.attack;
        const start = attack ? combo.segments.findIndex((s) => s.skill === attack) : -1;
        combo.start = Math.max(start, 0);
      }

      const graph = entity.tryGetComponent(AnimGraphComponent)?.graph;
      if (!graph) continue;
      if (slots.jumpAsked && graph.state !== slots.jumpState) slots.jumpAsked = 0;
      const intent = entity.tryGetComponent(MoveIntentComponent);
      for (const def of modes?.modes.values() ?? []) {
        if (!def.locomotion) continue;
        const on = modes!.active.some((active) => active.mode === def);
        graph.set(def.locomotion, on);
        if (on && intent) intent.jump = false;
      }
      for (const key of SKILL_KEYS) {
        const keySkill = slots.skillFor(key, mapped);
        const index = keySkill === undefined ? -1 : (slots.keys[key] ?? []).indexOf(keySkill);
        graph.set(KEY_CAST_PARAMS[key], index);
        if (index >= 0 || !intent?.[key]) continue;
        intent[key] = false;
        const jump =
          skill === undefined
            ? undefined
            : slots.signals
                .get(skill)
                ?.find(
                  (s) => s.on === keySkill && s.start <= cast!.elapsed && cast!.elapsed < s.end,
                );
        if (jump) {
          slots.jumpAsked = jump.jump;
          slots.jumpState = graph.state;
        }
      }
      graph.set(JUMP_PARAM, slots.jumpAsked);
    }
  }
}

function run(
  action: CastHookAction,
  modes: CombatModeComponent | undefined,
  slots: SkillSlotsComponent,
  cast: number,
): void {
  switch (action.kind) {
    case 'openMode':
      modes?.open(action.mode, action.seconds);
      return;
    case 'closeMode':
      modes?.close(action.mode);
      return;
    case 'changeKey':
      slots.make(action.change, cast);
  }
}
