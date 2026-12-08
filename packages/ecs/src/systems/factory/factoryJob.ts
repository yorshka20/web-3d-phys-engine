import { factoryTickProgram } from '@factory/gpu/program';
import type { FactoryGraph } from '@factory/index';
import { encodeInstanceEmission } from '@renderer/frame/types';
import type { FactoryJob } from '@renderer/frame/factory';
import type { FactoryComponent } from '../../components/factory/FactoryComponent';

/**
 * The frame's GPU work for a factory, and the step of its GPU phase (FactoryGpuPhase):
 *
 * - `upload`: compile pending edits, send graph and state, run the banked ticks.
 * - `running`: run the banked ticks, ask for the state back into the mirror. An edit (the
 *   factory turns dirty) moves to `draining`.
 * - `draining`: no ticks; ask for the state back. Only a readback taken in this phase is exact
 *   (no tick ran since it was asked), so once one comes back the edits are applied to it and
 *   the result goes up.
 */
export function factoryJob(
  entityId: number,
  component: FactoryComponent,
  streamsOf: (graph: FactoryGraph) => Pick<FactoryJob, 'cargo' | 'fluid'>,
): FactoryJob {
  const world = component.factory;
  if (component.gpu === 'running' && world.dirty) {
    component.gpu = 'draining';
    component.drained = false;
  }
  if (component.gpu === 'draining' && component.drained) component.gpu = 'upload';

  const upload = component.gpu === 'upload';
  if (upload) {
    world.sync();
    component.gpu = 'running';
  }
  const draining = component.gpu === 'draining';
  const ticks = draining ? 0 : component.owedTicks;
  if (!draining) component.owedTicks = 0;

  const { state } = world;
  return {
    entityId,
    program: factoryTickProgram,
    graph: world.graph,
    state: upload ? state : undefined,
    ticks,
    ...streamsOf(world.graph),
    readback: upload
      ? undefined
      : {
          into: state,
          done: (tick) => {
            if (world.state !== state) return;
            state.tick = tick;
            if (draining && component.gpu === 'draining') component.drained = true;
          },
        },
  };
}

/** Per item of a graph: its cell in the cargo atlas. */
export function cargoIconCells(
  graph: FactoryGraph,
  cells: ReadonlyMap<string, number>,
): Int32Array {
  return Int32Array.from(graph.items, (item) => cells.get(item) ?? 0);
}

/** Per item of a graph: its tint in a pipe (FactoryFluid.tint), black for what has none. */
export function fluidTints(
  graph: FactoryGraph,
  tints: ReadonlyMap<string, readonly [number, number, number]>,
): Int32Array {
  const table = new Int32Array(graph.items.length * 2);
  const peak = new Float32Array(table.buffer);
  graph.items.forEach((item, i) => {
    const tint = tints.get(item);
    if (!tint) return;
    const [hue, brightest] = encodeInstanceEmission(...tint);
    table[i * 2] = hue;
    peak[i * 2 + 1] = brightest;
  });
  return table;
}
