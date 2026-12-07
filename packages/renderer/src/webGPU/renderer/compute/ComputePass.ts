import type { FrameData } from '../../../frame/types';
import { Inject, ServiceTokens } from '../../core/decorators';
import { GPUPassTimer } from '../../core/GPUPassTimer';
import type { ComputeStage } from './ComputeStage';

/**
 * The frame's compute work, encoded ahead of every render pass so they read its results. The
 * stages' order is their dependency order. A frame without work opens no pass: on a tiled GPU an
 * empty compute pass still splits the render passes around it.
 */
export class ComputePass {
  private readonly active: ComputeStage[] = [];

  @Inject(ServiceTokens.GPU_PASS_TIMER) private accessor gpuPassTimer!: GPUPassTimer;

  constructor(private readonly stages: readonly ComputeStage[]) {}

  async preload(frame: FrameData): Promise<void> {
    await Promise.all(this.stages.map((stage) => stage.preload(frame)));
  }

  prepare(frame: FrameData): void {
    this.active.length = 0;
    for (const stage of this.stages) {
      if (stage.prepare(frame)) this.active.push(stage);
    }
  }

  encode(commandEncoder: GPUCommandEncoder): void {
    if (this.active.length === 0) return;
    const pass = commandEncoder.beginComputePass({
      label: 'compute_pass',
      timestampWrites: this.gpuPassTimer.timestampWrites(commandEncoder, 'compute'),
    });
    for (const stage of this.active) stage.encode(pass);
    pass.end();
  }
}
