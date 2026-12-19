import { SpeakerComponent, type SpeechCue } from '../../components/audio/SpeakerComponent';
import { AnimEventsComponent } from '../../components/rendering/AnimEventsComponent';
import { SystemPriorities } from '../../constants/systemPriorities';
import type { Entity } from '../../core/ecs/Entity';
import { System } from '../../core/ecs/System';
import { requestSound } from '../../entities/sound';

// The AnimationEvent a clip has its character say something at: its string names the trigger
const TRIGGER_VOICE = 'TriggerVoice';
// Seconds a line cut short by another fades over
const CUT_FADE = 0.05;
const WEIGHT = 50;

/**
 * Decides what each speaker says at the triggers it meets: a cue waits its rule's delay, comes by
 * its chance, not again within its cooldown, and picks one of its lines, not the same twice running;
 * the speaker says it unless it is saying something that may not be cut short.
 */
export class SpeakerSystem extends System {
  constructor() {
    super('SpeakerSystem', SystemPriorities.SPEECH, 'render');
  }

  update(deltaTime: number): void {
    for (const entity of this.world.getEntitiesWithComponents([SpeakerComponent])) {
      const speaker = entity.getComponent<SpeakerComponent>(SpeakerComponent.componentName);
      speaker.clock += deltaTime;
      const { speaking, voices, waiting, cues, clock } = speaker;
      if (speaking?.sound.posted && (speaking.sound.posting?.done ?? true)) {
        speaker.cooling.set(speaking.rule, clock + voices.rules[speaking.rule].cooldown);
        speaker.speaking = undefined;
      }
      for (const event of entity.tryGetComponent(AnimEventsComponent)?.fired ?? []) {
        if (event.functionName !== TRIGGER_VOICE) continue;
        cues.push({ trigger: event.stringParameter, late: 0 });
      }
      for (const cue of cues) {
        const trigger = voices.triggers[cue.trigger];
        if (trigger) waiting.push({ cue, at: clock - cue.late + voices.rules[trigger.rule].delay });
      }
      cues.length = 0;
      const due = waiting.filter(({ at }) => at <= clock);
      if (due.length === 0) continue;
      speaker.waiting.splice(0, waiting.length, ...waiting.filter(({ at }) => at > clock));
      for (const { cue, at } of due) this.say(entity, speaker, { ...cue, late: clock - at });
    }
  }

  private say(entity: Entity, speaker: SpeakerComponent, cue: SpeechCue): void {
    const { voices, clock, cooling, said, speaking, bank } = speaker;
    const { rule: name, voices: lines } = voices.triggers[cue.trigger];
    const rule = voices.rules[name];
    if (Math.random() >= rule.probability) return;
    if (clock < (cooling.get(name) ?? 0)) return;
    cooling.set(name, clock + rule.cooldown);

    let left = Math.random() * lines.reduce((sum, { weight = WEIGHT }) => sum + weight, 0);
    let index = lines.findIndex(({ weight = WEIGHT }) => (left -= weight) < 0);
    if (index < 0) index = lines.length - 1;
    if (index === said.get(name)) index = (index + 1) % lines.length;
    said.set(name, index);

    if (speaking) {
      const over = voices.rules[speaking.rule];
      const may =
        rule.interrupts === 'always' ||
        (rule.interrupts === 'abandoned' && over.interrupts === 'never');
      const outranks =
        rule.priority > over.priority || (rule.interruptsEqual && rule.priority === over.priority);
      if (!may || !outranks) return;
      speaking.sound.posting?.stop(CUT_FADE);
    }
    speaker.speaking = {
      rule: name,
      sound: requestSound(this.world, entity, {
        bank,
        event: lines[index].event,
        kind: 'voice',
        late: cue.late,
        hold: cue.hold,
      }),
    };
  }
}
