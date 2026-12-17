import { mat4 } from 'gl-matrix';
import { CutsceneComponent } from '@ecs/components/cutscene/CutsceneComponent';
import { LightSource3DComponent } from '@ecs/components/rendering/LightSource3DComponent';
import { MeshRenderComponent } from '@ecs/components/rendering/render/MeshRenderComponent';
import { SkeletonComponent } from '@ecs/components/rendering/SkeletonComponent';
import { Transform3DComponent } from '@ecs/components/physics/Transform3DComponent';
import type { World } from '@ecs/core/ecs/World';
import { lightShareAt, seenAt } from '@animation/cutscene/evaluate';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
// The page shell: the canvas sizes itself to the body, which an unstyled page lets grow with it
import '../../../boot.css';
import { bootApp } from '../../../app/boot';
import { createHGRPStage, HGRP_CAMERA, hgrpRendererExtensions } from '..';
import { hgrpStage, setHGRPCharacterVisible } from '../characters';
import {
  endHGRPCutscene,
  hgrpCutscenes,
  hgrpCutsceneTime,
  openHGRPCutscene,
  seekHGRPCutscene,
  setHGRPCutscenePlaying,
} from '../cutscene';

// The set's story cutscenes on the stage: everything they name is there, they play through, and a
// time sought shows what playing to it does
const manifest = await fetch(import.meta.env.VITE_HGRP_MANIFEST).then(
  (response) => (response.ok ? response.json() : undefined),
  () => undefined,
);
const ids = ['cutscene_e1m1_2_f', 'cutscene_e1m1_2_m'].filter(
  (id) => `_cutscenes/${id}/cutscene.json` in (manifest?.files ?? {}),
);

const frames = async (count: number) => {
  for (let k = 0; k < count; k++) await new Promise(requestAnimationFrame);
};

describe.skipIf(ids.length === 0)('the story cutscenes on the stage', () => {
  let world: World;
  const errors: unknown[][] = [];

  const scene = () =>
    world
      .getEntitiesWithComponents([CutsceneComponent])[0]
      .getComponent<CutsceneComponent>(CutsceneComponent.componentName);

  // Where each performer's bones are, in the world
  const poses = () =>
    new Map(
      scene().players.flatMap(({ actor, entity: id }) => {
        const entity = world.getEntityById(id)!;
        const bones = entity.tryGetComponent(SkeletonComponent)?.worldMatrices;
        if (actor.body.length === 0 || !bones) return [];
        const at = entity.tryGetComponent(Transform3DComponent)!.getWorldMatrix(mat4.create());
        return [[actor.id, [...at, ...bones]] as const];
      }),
    );

  beforeAll(async () => {
    vi.spyOn(console, 'error').mockImplementation((...args) => void errors.push(args));
    const game = await bootApp({
      stage: (world) => createHGRPStage(world, () => undefined),
      camera: HGRP_CAMERA,
      coordinate: false,
      targetIndicator: false,
      cameraShortcuts: false,
      rendererExtensions: hgrpRendererExtensions(),
    });
    world = game.getWorld();
    await window.hgrp!.ready;
    for (const character of hgrpStage.characters) {
      if (character.visible) await setHGRPCharacterVisible(world, character, false);
    }
    errors.length = 0;
  });

  afterAll(() => vi.restoreAllMocks());

  it.each(ids)('%s shows whom and what it says, when it says', async (id) => {
    const before = world.getEntitiesWithComponents([Transform3DComponent]).length;
    await openHGRPCutscene(world, id, { holdAt: 0 });
    expect(hgrpCutscenes.getState().error).toBe('');
    expect(hgrpCutscenes.getState().shown?.missing).toEqual([]);
    const { cutscene, players, lamps } = scene();
    expect(lamps).toHaveLength(cutscene.lights?.length ?? 0);
    for (const { start, out, in: from } of cutscene.shots) {
      const t = Math.min(start + (out - from) * 0.8, cutscene.duration - 0.05);
      seekHGRPCutscene(t);
      await frames(20);
      for (const { actor, entity } of players) {
        if (actor.kind === 'effect') continue;
        const shown = world.getEntityById(entity)?.tryGetComponent(MeshRenderComponent)?.visible;
        expect([actor.id, t, shown]).toEqual([actor.id, t, seenAt(actor.visible, t)]);
      }
      for (const { light, entity } of lamps) {
        const { weight } = world.getEntityById(entity)!.tryGetComponent(LightSource3DComponent)!;
        expect([light.source, weight]).toEqual([light.source, lightShareAt(light, t)]);
      }
    }
    endHGRPCutscene(world);
    await frames(5);
    expect(world.getEntitiesWithComponents([Transform3DComponent]).length).toBe(before);
    expect(errors).toEqual([]);
  });

  it.each(ids)(
    '%s plays through, a time sought being the time played to',
    async (id) => {
      await openHGRPCutscene(world, id);
      const played: { time: number; at: Map<string, readonly number[]> }[] = [];
      const { duration } = hgrpCutscenes.getState().shown!.cutscene;
      for (const stop of [1, 8, 15, 20, 23, 26, 29]) {
        await vi.waitFor(() => expect(hgrpCutsceneTime()).toBeGreaterThan(stop), {
          timeout: 60_000,
          interval: 5,
        });
        setHGRPCutscenePlaying(false);
        await frames(3);
        played.push({ time: hgrpCutsceneTime(), at: poses() });
        setHGRPCutscenePlaying(true);
      }
      await vi.waitFor(() => expect(hgrpCutscenes.getState().shown).toBeUndefined(), {
        timeout: 60_000,
      });
      await openHGRPCutscene(world, id, { holdAt: duration });
      for (const { time, at } of played.reverse()) {
        seekHGRPCutscene(time);
        await frames(3);
        for (const [actor, sought] of poses()) {
          const far = Math.max(...sought.map((value, k) => Math.abs(value - at.get(actor)![k])));
          expect(far, `${actor} at ${time}`).toBeLessThan(1e-3);
        }
      }
      endHGRPCutscene(world);
      expect(errors).toEqual([]);
    },
    180_000,
  );
});
