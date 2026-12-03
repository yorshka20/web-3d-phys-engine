import { Component } from '@ecs/core/ecs/Component';

/**
 * Skeletal pose state for a glTF-sourced skinned model, plus the playback intent that drives
 * it. Buffers are allocated lazily by SkeletalAnimationSystem once the asset is resolvable —
 * their sizes come from the document's node and joint counts, so the component cannot size
 * them at construction.
 *
 * Pose and playback live in one component because a skeleton has exactly one active clip
 * today; blending would introduce its own state and can split out then.
 */
// The clip playback hands over to (an entrance into its idle): by default once a one-shot clip
// reaches its end, with a cut; an Animator transition says when and how long it crossfades
export interface SkeletonClipCue {
  clipIndex: number;
  loop: boolean;
  // Seconds played of the current clip at which the handover starts; its end when absent
  at?: number;
  // Seconds the outgoing clip keeps blending out once the incoming one has started
  fade?: number;
  // Clip time the incoming clip starts at
  offset?: number;
}

// The outgoing clip of a crossfade in progress, played on from where the handover left it
export interface SkeletonClipFade {
  clipIndex: number;
  loop: boolean;
  time: number;
  // Seconds it has played, its loops included (its state's clock, as `elapsed`)
  elapsed: number;
  // Seconds into the crossfade, of `duration`
  progress: number;
  duration: number;
}

export interface SkeletonComponentProps {
  clipIndex?: number;
  speed?: number;
  loop?: boolean;
  playing?: boolean;
  next?: SkeletonClipCue;
}

export class SkeletonComponent extends Component {
  static componentName = 'Skeleton';

  // Playback intent
  clipIndex: number;
  private clipTime = 0;
  private playedTime = 0;
  speed: number;
  loop: boolean;
  playing: boolean;
  // Taken over by SkeletalAnimationSystem when the cue is due; whoever picks another clip clears
  // it, or the old sequence would cut in when the new clip ends
  next: SkeletonClipCue | undefined;
  // Set by SkeletalAnimationSystem at a handover that crossfades; a seek (setting `time`) ends it
  fade: SkeletonClipFade | undefined = undefined;

  // Local pose, one entry per document node, initialized from the bind pose and overwritten
  // by the animation channels each frame. Kept as TRS because channels drive them separately.
  translations?: Float32Array; // 3 per node
  rotations?: Float32Array; // 4 per node, quaternion xyzw
  scales?: Float32Array; // 3 per node

  worldMatrices?: Float32Array; // 16 per node, composed down the hierarchy

  // One joint palette per document skin: worldMatrix(joint) * inverseBindMatrix(joint).
  // Uploaded verbatim as the skinning storage buffer.
  palettes: Float32Array[] = [];

  // Morph weights per mesh instance (GLTFModel.instances order), present only for an instance
  // whose mesh has morph targets. Reset to the mesh's default weights every frame, like the
  // local pose, so a layer that adds to them (the face rig's blendshapes) never accumulates.
  morphWeights: (Float32Array | undefined)[] = [];

  // Per document node, whether its object is active (GameObject.m_IsActive): 1 unless a clip
  // playing this frame switches it off. Reset every frame, like the local pose.
  nodeActive?: Uint8Array;

  // The Animator float parameters a clip carries, sampled at the current time, by
  // Animator.StringToHash of the name (CRC32: `WeaponHide` = 2765131272). Rewritten every
  // frame the clip is applied: a clip without a parameter leaves it absent.
  readonly parameters = new Map<number, number>();

  constructor(props: SkeletonComponentProps = {}) {
    super(SkeletonComponent.componentName);
    this.clipIndex = props.clipIndex ?? 0;
    this.speed = props.speed ?? 1;
    this.loop = props.loop ?? true;
    this.playing = props.playing ?? true;
    this.next = props.next;
  }

  /** The playhead in the clip, seconds; a looping clip wraps it. */
  get time(): number {
    return this.clipTime;
  }

  /**
   * Moves the playhead: a seek, which starts the clip's play at `time` — `elapsed` restarts
   * from there. Playback advances through `advance` instead.
   */
  set time(time: number) {
    this.clipTime = time;
    this.playedTime = time;
    this.fade = undefined;
  }

  /**
   * Seconds the clip has played since it started (or was sought), its loops included. An
   * Animator state does not re-enter when its motion loops, so what runs on the state's clock
   * (the effects it fires) runs on this one, not on the wrapping playhead.
   */
  get elapsed(): number {
    return this.playedTime;
  }

  /** Playback moving the playhead to `time` after `delta` seconds of play. */
  advance(time: number, delta: number): void {
    this.clipTime = time;
    this.playedTime += delta;
  }

  /** Whether the node's object is active this frame; true before the first pose. */
  isNodeActive(node: number): boolean {
    return this.nodeActive === undefined || this.nodeActive[node] !== 0;
  }

  get initialized(): boolean {
    return this.worldMatrices !== undefined;
  }

  reset(): void {
    super.reset();
    this.clipIndex = 0;
    this.time = 0;
    this.speed = 1;
    this.loop = true;
    this.playing = true;
    this.next = undefined;
    this.fade = undefined;
    this.nodeActive = undefined;
    this.translations = undefined;
    this.rotations = undefined;
    this.scales = undefined;
    this.worldMatrices = undefined;
    this.palettes = [];
    this.morphWeights = [];
    this.parameters.clear();
  }
}
