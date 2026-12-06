import { beforeEach, describe, expect, it } from 'vitest';
import { testTuning } from '../../movement/__tests__/tuning';
import {
  AttackComboComponent,
  type AttackComboSegment,
} from '../../../components/combat/AttackComboComponent';
import { CharacterMovementComponent } from '../../../components/movement/CharacterMovementComponent';
import { AnimGraphComponent } from '../../../components/rendering/AnimGraphComponent';
import { World } from '../../../core/ecs/World';
import { AttackComboSystem } from '../AttackComboSystem';
import type { AnimGraphInstance } from '@animation/graph/program';

// Three segments the way a skill timeline gives them: a chain window to the next one, the
// next let in early within an allow window, anything let in after the exclusive time
const SEGMENTS: AttackComboSegment[] = [
  {
    skill: 'attack_1',
    states: ['attack_1'],
    chains: [{ start: 0, end: 1, next: 1 }],
    exclusive: 0.8,
    allows: [{ start: 0.4, end: 1, next: [1] }],
  },
  {
    skill: 'attack_2',
    states: ['attack_2', 'attack_2_2'],
    chains: [{ start: 0.2, end: 1, next: 2 }],
    exclusive: 0.8,
    allows: [{ start: 0.5, end: 1, next: [2] }],
  },
  {
    skill: 'attack_3',
    states: ['attack_3'],
    chains: [{ start: 0, end: 2, next: 0 }],
    exclusive: 1.5,
    allows: [{ start: 1, end: 2, next: [0] }],
  },
];

describe('AttackComboSystem', () => {
  let world: World;
  let movement: CharacterMovementComponent;
  let params: Map<string, number | boolean>;
  let graphState: string;

  beforeEach(() => {
    (World as unknown as { instance: World | null }).instance = null;
    world = new World();
    world.addSystem(new AttackComboSystem());
    const character = world.createEntity('object');
    movement = world.createComponent(CharacterMovementComponent, {
      tuning: testTuning(),
    }) as CharacterMovementComponent;
    const combo = world.createComponent(AttackComboComponent, {
      param: 'combo',
      openParam: 'open',
      segments: SEGMENTS,
    }) as AttackComboComponent;
    const anim = world.createComponent(AnimGraphComponent, {}) as AnimGraphComponent;
    params = new Map();
    graphState = 'idle';
    anim.graph = {
      set: (name: string, value: number | boolean) => params.set(name, value),
      get state() {
        return graphState;
      },
    } as unknown as AnimGraphInstance;
    for (const component of [movement, combo, anim]) character.addComponent(component);
    world.addEntity(character);
  });

  const frame = async (state: string, seconds = 0.1) => {
    graphState = state;
    await world.updateRender(seconds);
    return { next: params.get('combo'), open: params.get('open') };
  };

  it('goes on to the segment each chain window names, and wraps after the last', async () => {
    expect(await frame('idle')).toEqual({ next: 0, open: true });
    expect((await frame('attack_1')).next).toBe(1);
    expect((await frame('attack_2')).next).toBe(0);
    // A window that opens late: the segment's start still starts the combo over
    expect((await frame('attack_2', 0.3)).next).toBe(2);
    expect((await frame('attack_3')).next).toBe(0);
  });

  it('lets the next attack cut a segment short within its allow window or past its exclusive time', async () => {
    expect((await frame('attack_1')).open).toBe(false);
    expect((await frame('attack_1', 0.3)).open).toBe(false);
    expect(await frame('attack_1', 0.1)).toEqual({ next: 1, open: true });
    // Past the chain window the combo starts over, which the allow window does not list, but
    // the exclusive time is over
    expect(await frame('attack_1', 0.7)).toEqual({ next: 0, open: true });
  });

  it('keeps one clock across a segment’s parts', async () => {
    await frame('attack_2');
    await frame('attack_2', 0.3);
    expect(await frame('attack_2_2', 0.2)).toEqual({ next: 2, open: true });
  });

  it('keeps the chain through a dodge or a step, until the window closes', async () => {
    await frame('attack_1');
    expect((await frame('dodge_back', 0.5)).next).toBe(1);
    expect((await frame('move', 0.3)).next).toBe(1);
    expect((await frame('idle', 0.3)).next).toBe(0);
  });

  it('starts over after a jump', async () => {
    await frame('attack_1');
    await frame('attack_1', 0.5);
    movement.jumping = true;
    expect(await frame('jump_idle_l')).toEqual({ next: 0, open: true });
    movement.jumping = false;
    expect((await frame('land_idle_l')).next).toBe(0);
  });
});
