import type { AnimGraphDef } from '@animation/graph/graph';
import { AnimGraphInstance, compileAnimGraph } from '@animation/graph/program';
import { AnimGraphComponent, type ClipPick } from '../components/rendering/AnimGraphComponent';
import { Entity } from '../core/ecs/Entity';

/**
 * Plays one clip on the entity by hand: `graph` (a single-clip graph, singleClipGraph) from
 * `elapsed` seconds, recorded as `pick`. Leaves the playing / paused choice as it is.
 */
export function playClip(entity: Entity, graph: AnimGraphDef, pick: ClipPick, elapsed = 0): void {
  const playback = entity.tryGetComponent(AnimGraphComponent);
  if (!playback) return;
  const instance = new AnimGraphInstance(compileAnimGraph(graph));
  instance.seek(elapsed);
  playback.graph = instance;
  playback.pick = { ...pick };
}

/** The clip the entity plays by hand; undefined while it plays any other graph, or none. */
export function clipPickOf(entity: Entity): ClipPick | undefined {
  return entity.tryGetComponent(AnimGraphComponent)?.pick;
}

/** Puts a graph that is not a pick on the entity (undefined: the bind pose). */
export function playGraph(entity: Entity, graph: AnimGraphInstance | undefined): void {
  const playback = entity.tryGetComponent(AnimGraphComponent);
  if (!playback) return;
  playback.graph = graph;
  playback.pick = undefined;
}
