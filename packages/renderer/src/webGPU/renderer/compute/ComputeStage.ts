import type { FrameData } from '../../../frame/types';

/**
 * One kind of per-frame GPU work whose result only the GPU reads this frame (a CPU reader
 * would get it a frame late). ComputePass runs the stages in a fixed order, before any render
 * pass, in one compute pass.
 */
export interface ComputeStage {
  /** Builds the pipelines and the static data of the frame's work, off the frame path. */
  preload(frame: FrameData): Promise<void>;
  /**
   * Finds or creates the frame's resources and writes its inputs; whether it dispatches this
   * frame. Runs before anything is encoded.
   */
  prepare(frame: FrameData): boolean;
  /** Records the dispatches prepare found; allocates nothing. */
  encode(pass: GPUComputePassEncoder): void;
}
