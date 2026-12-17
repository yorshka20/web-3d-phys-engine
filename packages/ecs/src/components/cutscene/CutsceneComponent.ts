import type { SequenceRun } from '@animation/sequence/evaluate';
import type { SequenceItem } from '@animation/sequence/types';
import type { CutsceneSources } from '@animation/cutscene/sources';
import type { Cutscene, CutsceneActor, CutsceneLight } from '@animation/cutscene/types';
import { Component } from '../../core/ecs/Component';

/** What plays a cutscene's sounds, and tells its time by them while they play. */
export interface CutsceneSoundtrack {
  /** Plays from timeline time `from`; called again after a seek, a resume or a change of speed. */
  play(cutscene: Cutscene, from: number, speed: number): void;
  stop(): void;
  /** The timeline time being heard; undefined, the cutscene runs on the frame's time. */
  now(): number | undefined;
}

/** An actor as it plays: its entity, and the timeline of its tracks. */
export interface CutscenePlayer {
  actor: CutsceneActor;
  entity: string;
  run: SequenceRun;
}

/** A light of its own as it plays: the entity that shines. */
export interface CutsceneLamp {
  light: CutsceneLight;
  entity: string;
}

export interface CutsceneComponentProps {
  cutscene: Cutscene;
  sources: CutsceneSources;
  players?: CutscenePlayer[];
  lamps?: CutsceneLamp[];
  unitsPerMetre?: number;
  soundtrack?: CutsceneSoundtrack;
  playing?: boolean;
  speed?: number;
  hold?: boolean;
  handBack?: (() => void)[];
}

/**
 * A cutscene playing (laid by `playCutscene`, taken away by `endCutscene`): its one clock, which
 * every track is read at. CutsceneSystem moves it on and the actors' timelines follow it;
 * SequenceCameraSystem shows its shots.
 */
export class CutsceneComponent extends Component {
  static componentName = 'Cutscene';

  cutscene!: Cutscene;
  sources!: CutsceneSources;
  players: CutscenePlayer[] = [];
  lamps: CutsceneLamp[] = [];
  // World units per metre of the cutscene
  unitsPerMetre = 1;
  soundtrack: CutsceneSoundtrack | undefined = undefined;
  // Seconds; set by `seek`
  time = 0;
  playing = true;
  speed = 1;
  // Stays on its last frame at the end, paused, rather than ending
  hold = false;
  // The time was set rather than run to: nothing that happens in between happens
  jumped = true;
  // The speed the soundtrack was last told to play at; 0, stopped
  heardAt = 0;
  // The shots by start
  shots: SequenceItem[] = [];
  // Puts back what the cutscene took over, last taken first
  handBack: (() => void)[] = [];

  constructor(props: CutsceneComponentProps) {
    super(CutsceneComponent.componentName);
    this.assign(props);
  }

  seek(time: number): void {
    this.time = Math.min(Math.max(time, 0), this.cutscene.duration);
    this.jumped = true;
  }

  recreate(props: CutsceneComponentProps): void {
    this.reset();
    this.assign(props);
  }

  reset(): void {
    super.reset();
    this.time = 0;
    this.jumped = true;
    this.heardAt = 0;
  }

  private assign(props: CutsceneComponentProps): void {
    this.cutscene = props.cutscene;
    this.sources = props.sources;
    this.players = props.players ?? [];
    this.lamps = props.lamps ?? [];
    this.unitsPerMetre = props.unitsPerMetre ?? 1;
    this.soundtrack = props.soundtrack;
    this.playing = props.playing ?? true;
    this.speed = props.speed ?? 1;
    this.hold = props.hold ?? false;
    this.handBack = props.handBack ?? [];
    this.shots = [...props.cutscene.shots].sort((a, b) => a.start - b.start);
  }
}
