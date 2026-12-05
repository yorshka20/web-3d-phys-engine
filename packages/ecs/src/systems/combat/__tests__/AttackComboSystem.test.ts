import { beforeEach, describe, expect, it } from 'vitest';
import { testTuning } from '../../movement/__tests__/tuning';
import { AttackComboComponent } from '../../../components/combat/AttackComboComponent';
import { CharacterMovementComponent } from '../../../components/movement/CharacterMovementComponent';
import { AnimGraphComponent } from '../../../components/rendering/AnimGraphComponent';
import { World } from '../../../core/ecs/World';
import { AttackComboSystem } from '../AttackComboSystem';
import type { AnimGraphInstance } from '@animation/graph/program';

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
      segments: [
        { state: 'attack_1', window: 1 },
        { state: 'attack_2', window: 1 },
        { state: 'attack_3', window: 2 },
      ],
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

  const frame = (state: string, seconds = 0.1) => {
    graphState = state;
    return world.updateRender(seconds);
  };

  it('goes on to the next segment within the window, and wraps after the last', async () => {
    await frame('idle');
    expect(params.get('combo')).toBe(0);
    await frame('attack_1');
    expect(params.get('combo')).toBe(1);
    await frame('attack_2');
    expect(params.get('combo')).toBe(2);
    await frame('attack_3');
    expect(params.get('combo')).toBe(0);
  });

  it('keeps the chain through a dodge or a step, until the window closes', async () => {
    await frame('attack_1');
    await frame('dodge_back', 0.5);
    expect(params.get('combo')).toBe(1);
    await frame('move', 0.3);
    expect(params.get('combo')).toBe(1);
    await frame('idle', 0.3);
    expect(params.get('combo')).toBe(0);
  });

  it('starts over after a jump', async () => {
    await frame('attack_1');
    await frame('attack_2');
    movement.jumping = true;
    await frame('jump_idle_l');
    expect(params.get('combo')).toBe(0);
    movement.jumping = false;
    await frame('land_idle_l');
    expect(params.get('combo')).toBe(0);
  });
});
