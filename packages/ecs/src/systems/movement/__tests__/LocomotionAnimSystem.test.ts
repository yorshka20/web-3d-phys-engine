import { beforeEach, describe, expect, it } from 'vitest';
import { CharacterMovementComponent } from '../../../components/movement/CharacterMovementComponent';
import { LocomotionAnimComponent } from '../../../components/movement/LocomotionAnimComponent';
import { MoveIntentComponent } from '../../../components/movement/MoveIntentComponent';
import { AnimCurvesComponent } from '../../../components/rendering/AnimCurvesComponent';
import { AnimGraphComponent } from '../../../components/rendering/AnimGraphComponent';
import { World } from '../../../core/ecs/World';
import { LocomotionAnimSystem } from '../LocomotionAnimSystem';
import { animatorHash } from '@animation/clip/parameters';
import type { AnimGraphInstance } from '@animation/graph/program';

const NEW_TURN = animatorHash('isDuringNewTurnInsitu');
const TURN_PLAYED = animatorHash('turnAnimRootMotionPercent');
const deg = (degrees: number) => (degrees * Math.PI) / 180;

describe('LocomotionAnimSystem turn on the spot', () => {
  let world: World;
  let intent: MoveIntentComponent;
  let movement: CharacterMovementComponent;
  let curves: Map<number, number>;
  let params: Map<string, number | boolean>;

  beforeEach(() => {
    (World as unknown as { instance: World | null }).instance = null;
    world = new World();
    world.addSystem(new LocomotionAnimSystem());
    const character = world.createEntity('object');
    intent = world.createComponent(MoveIntentComponent, {}) as MoveIntentComponent;
    movement = world.createComponent(CharacterMovementComponent, {
      gaitSpeeds: { walk: 1, run: 4, sprint: 6 },
    }) as CharacterMovementComponent;
    const locomotion = world.createComponent(LocomotionAnimComponent, {
      params: {
        turnInPlace: { face: 'face', angleA: 'a', angleB: 'b', onA: 'onA', again: 'again' },
      },
    }) as LocomotionAnimComponent;
    const anim = world.createComponent(AnimGraphComponent, {}) as AnimGraphComponent;
    params = new Map();
    anim.graph = {
      set: (name: string, value: number | boolean) => params.set(name, value),
    } as unknown as AnimGraphInstance;
    const curveComponent = world.createComponent(AnimCurvesComponent, {}) as AnimCurvesComponent;
    curves = curveComponent.values;
    for (const component of [intent, movement, locomotion, anim, curveComponent]) {
      character.addComponent(component);
    }
    world.addEntity(character);
  });

  // Facing +Z, asked to face the way at `degrees` to its left
  const face = (degrees: number) => {
    intent.face[0] = Math.sin(deg(degrees));
    intent.face[1] = Math.cos(deg(degrees));
  };

  it('holds the next turn’s angle in the state it enters, then the turn’s own in its window', async () => {
    face(120);
    await world.updateRender(1 / 60);
    expect(params.get('face')).toBeCloseTo(deg(120), 6);
    expect(params.get('onA')).toBe(false);
    expect(params.get('a')).toBeCloseTo(deg(120), 6);
    expect(params.has('b')).toBe(false);

    // The turn's clips come in: it is A's, and keeps following while its window is open
    curves.set(NEW_TURN, 1).set(TURN_PLAYED, 0);
    face(130);
    await world.updateRender(1 / 60);
    expect(params.get('onA')).toBe(true);
    expect(params.get('a')).toBeCloseTo(deg(130), 6);

    // Window closed: A holds, the angle waits in B
    curves.set(NEW_TURN, -0.01).set(TURN_PLAYED, 0.5);
    face(140);
    await world.updateRender(1 / 60);
    expect(params.get('a')).toBeCloseTo(deg(130), 6);
    expect(params.get('b')).toBeCloseTo(deg(140), 6);
  });

  it('warps the clips’ turn to land on the way to face once it holds still', async () => {
    face(120);
    curves.set(NEW_TURN, 1).set(TURN_PLAYED, 0.05);
    await world.updateRender(1 / 60);
    // The turn set out on 120°; half of it played, the body has turned 60° (still 60° to go)
    curves.set(NEW_TURN, -0.01).set(TURN_PLAYED, 0.5);
    movement.yaw = deg(60);
    await world.updateRender(1 / 60);
    expect(movement.rootTurnScale).toBeCloseTo(1, 6);
    expect(params.get('again')).toBe(false);
    // The way to face moved 15° further, then held: the rest of the turn plays 75 / 60 over
    face(135);
    await world.updateRender(1);
    expect(movement.rootTurnScale).toBeCloseTo(75 / 60, 6);
  });

  it('lets the clips turn at their own pace while the way to face swings, and asks for another turn when it got away', async () => {
    face(100);
    curves.set(NEW_TURN, 1).set(TURN_PLAYED, 0.05);
    await world.updateRender(1 / 60);
    curves.set(NEW_TURN, -0.01).set(TURN_PLAYED, 0.5);
    movement.yaw = deg(50);
    // Swinging 60° in a frame: 110° off, far past the 50° the turn has left
    face(160);
    await world.updateRender(1 / 60);
    expect(movement.rootTurnScale).toBe(1);
    expect(params.get('again')).toBe(true);
  });

  it('does not warp outside a turn', async () => {
    face(150);
    await world.updateRender(1);
    expect(movement.rootTurnScale).toBe(1);
    expect(params.get('again')).toBe(false);
  });
});
