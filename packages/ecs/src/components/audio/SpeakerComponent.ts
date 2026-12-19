import type { SoundBank } from '../../audio/SoundBank';
import { Component } from '../../core/ecs/Component';
import type { RequestedSound, SoundHold } from './SoundEmitterComponent';

/** How a kind of line is let through: a speaker says one at a time. */
export interface SpeechRule {
  // The higher cuts the lower short
  priority: number;
  // Which lines it may cut short: any, only those that never cut another (`abandoned`), or none
  interrupts: 'always' | 'abandoned' | 'never';
  // One of its own priority, too
  interruptsEqual: boolean;
  // 0 to 1
  probability: number;
  // Seconds from a line of the kind, and from its end, until the next
  cooldown: number;
  // Seconds waited before it is said
  delay: number;
}

/** What a speaker says at each trigger: one of `voices`, events of its bank, by the rule. */
export interface SpeakerVoices {
  rules: Readonly<Record<string, SpeechRule>>;
  triggers: Readonly<
    Record<string, { rule: string; voices: readonly { event: string; weight?: number }[] }>
  >;
}

/** Something the speaker is to say something at. */
export interface SpeechCue {
  trigger: string;
  // Seconds ago it was due
  late: number;
  hold?: SoundHold;
}

export interface SpeakerProps {
  bank: SoundBank;
  voices: SpeakerVoices;
}

/**
 * An entity that has a voice: the triggers it is to say something at (`cues`: its casts', and its
 * clips' TriggerVoice events), which SpeakerSystem answers with a line or not.
 */
export class SpeakerComponent extends Component {
  static componentName = 'Speaker';

  bank!: SoundBank;
  voices: SpeakerVoices = SILENT;
  readonly cues: SpeechCue[] = [];
  // Seconds it has been there, which the times below are on
  clock = 0;
  readonly waiting: { cue: SpeechCue; at: number }[] = [];
  // By rule: when its next line may come, and which of a trigger's was said last
  readonly cooling = new Map<string, number>();
  readonly said = new Map<string, number>();
  speaking: { rule: string; sound: RequestedSound } | undefined = undefined;

  constructor(props: SpeakerProps) {
    super(SpeakerComponent.componentName);
    this.assign(props);
  }

  recreate(props: SpeakerProps): void {
    this.reset();
    this.assign(props);
  }

  reset(): void {
    super.reset();
    this.voices = SILENT;
    this.cues.length = 0;
    this.clock = 0;
    this.waiting.length = 0;
    this.cooling.clear();
    this.said.clear();
    this.speaking = undefined;
  }

  private assign({ bank, voices }: SpeakerProps): void {
    this.bank = bank;
    this.voices = voices;
  }
}

const SILENT: SpeakerVoices = { rules: {}, triggers: {} };
