import { audioCues, sequenceDuration, type Sequence } from '@animation/sequence/types';

/**
 * Plays a sequence's audio track and is its clock while it plays (`SequenceRun.clock`): the
 * timeline follows the sound card's clock rather than the frame loop, so a long piece of music
 * and the motion never drift apart. Every start, seek or edit schedules the sounds again from
 * the timeline time it happens at; at the end it starts over from 0 when the timeline loops.
 */
export class SequenceAudio {
  private context: AudioContext | undefined;
  private readonly buffers = new Map<string, AudioBuffer>();
  private nodes: AudioBufferSourceNode[] = [];
  // While playing: the timeline time and the context time it started at
  private anchor: { timeline: number; context: number } | undefined;
  private sequence: Sequence | undefined;
  private loop = true;

  private contextOf(): AudioContext {
    return (this.context ??= new AudioContext());
  }

  /** Decodes a source's file; its length in seconds. */
  async load(source: string, data: ArrayBuffer): Promise<number> {
    const buffer = await this.contextOf().decodeAudioData(data);
    this.buffers.set(source, buffer);
    return buffer.duration;
  }

  has(source: string): boolean {
    return this.buffers.has(source);
  }

  get playing(): boolean {
    return this.anchor !== undefined;
  }

  /** Plays the audio track from timeline time `from`. */
  play(sequence: Sequence, from: number, loop: boolean): void {
    this.stop();
    const context = this.contextOf();
    void context.resume();
    this.sequence = sequence;
    this.loop = loop;
    const now = context.currentTime;
    for (const cue of audioCues(sequence, from)) {
      const buffer = this.buffers.get(cue.source);
      if (!buffer) continue;
      const node = context.createBufferSource();
      node.buffer = buffer;
      node.playbackRate.value = cue.speed;
      node.connect(context.destination);
      node.start(now + cue.delay, cue.offset, cue.duration);
      this.nodes.push(node);
    }
    this.anchor = { timeline: from, context: now };
  }

  stop(): void {
    for (const node of this.nodes) {
      node.stop();
      node.disconnect();
    }
    this.nodes = [];
    this.anchor = undefined;
  }

  /** The timeline time the sound is at; undefined while it is not playing. */
  now(): number | undefined {
    const { anchor, context, sequence } = this;
    if (!anchor || !context || !sequence) return undefined;
    const time = anchor.timeline + (context.currentTime - anchor.context);
    const duration = sequenceDuration(sequence);
    if (time < duration) return time;
    if (!this.loop) return duration;
    this.play(sequence, 0, true);
    return 0;
  }

  /** Stops, forgets every sound and closes the audio context. */
  dispose(): void {
    this.stop();
    this.buffers.clear();
    void this.context?.close();
    this.context = undefined;
  }
}
