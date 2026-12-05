import { beforeEach, describe, expect, it } from 'vitest';
import { testTuning } from './tuning';
import { CharacterMovementComponent } from '../../../components/movement/CharacterMovementComponent';
import { MoveIntentComponent } from '../../../components/movement/MoveIntentComponent';
import {
  type FollowSpeeds,
  SquadComponent,
  type SquadSetting,
} from '../../../components/movement/SquadComponent';
import { SquadFollowerComponent } from '../../../components/movement/SquadFollowerComponent';
import type { Entity } from '../../../core/ecs/Entity';
import { World } from '../../../core/ecs/World';
import { SquadFollowSystem } from '../SquadFollowSystem';

// One follower straight behind; two either side behind
const SETTING: SquadSetting = {
  schemes: [
    [{ angle: 180, radius: 2 }],
    [
      { angle: 135, radius: 2 },
      { angle: 225, radius: 2 },
    ],
  ],
  slotRefreshInterval: 0.5,
  inPosTolerance: 0.5,
  loosePosTolerance: 2.5,
  teleportDis: 20,
  changeGaitDis: 3,
  predictedTime: 0.5,
  speedRecordTime: 0.5,
  gaitChangeCD: 0.5,
};
const SPEEDS: FollowSpeeds = {
  walk: { minDistance: 0, maxDistance: 2, speedCurve: () => 1 },
  run: { minDistance: 1.5, maxDistance: 6, speedCurve: () => 1 },
  sprint: { minDistance: 6, maxDistance: 12, speedCurve: () => 1 },
};

describe('SquadFollowSystem', () => {
  let world: World;
  let leader: CharacterMovementComponent;
  let follower: CharacterMovementComponent;
  let intent: MoveIntentComponent;
  let squad: SquadComponent;
  let leaderId: string;

  const character = (ground: [number, number, number]): [Entity, CharacterMovementComponent] => {
    const entity = world.createEntity('object');
    const movement = world.createComponent(CharacterMovementComponent, {
      tuning: testTuning(),
    }) as CharacterMovementComponent;
    movement.ground = ground;
    entity.addComponent(movement);
    entity.addComponent(world.createComponent(MoveIntentComponent, {}));
    world.addEntity(entity);
    return [entity, movement];
  };

  beforeEach(() => {
    (World as unknown as { instance: World | null }).instance = null;
    world = new World();
    world.addSystem(new SquadFollowSystem());
    const [lead, leadMovement] = character([0, 0, 0]);
    // World units at twice the metres of the setting
    squad = world.createComponent(SquadComponent, { setting: SETTING, unit: 2 }) as SquadComponent;
    lead.addComponent(squad);
    leader = leadMovement;
    leaderId = lead.id;
    const [follow, followMovement] = character([0, 0, -4]);
    follow.addComponent(
      world.createComponent(SquadFollowerComponent, { leader: lead.id, speeds: SPEEDS }),
    );
    follower = followMovement;
    intent = follow.getComponent<MoveIntentComponent>(MoveIntentComponent.componentName);
  });

  it('stands while the leader is near, then goes to its slot once the leader gets away', async () => {
    // On its slot (2 m behind = 4 units): stands
    await world.updateRender(1 / 60);
    expect(intent.direction).toEqual([0, 0]);

    // The leader walks off 10 units along +Z: the slot is at z 6, the follower heads there
    leader.ground![2] = 10;
    await world.updateRender(1 / 60);
    expect(intent.direction[0]).toBeCloseTo(0, 6);
    expect(intent.direction[1]).toBeCloseTo(1, 6);
    // 10 units = 5 m from its slot: it runs
    expect(intent.gait).toBe('run');

    // Within inPosTolerance (0.5 m = 1 unit) of the slot it stands again
    follower.ground![2] = 5.5;
    await world.updateRender(1 / 60);
    expect(intent.direction).toEqual([0, 0]);
  });

  it('puts a follower left too far behind on its slot', async () => {
    leader.ground![2] = 50;
    await world.updateRender(1 / 60);
    expect(follower.ground![0]).toBeCloseTo(0, 6);
    expect(follower.ground![2]).toBeCloseTo(46, 6);
    expect(intent.direction).toEqual([0, 0]);
  });

  it('leads the slot by where the moving leader is heading', async () => {
    leader.speed = 4;
    leader.ground![2] = 10;
    await world.updateRender(1 / 60);
    // 4 units/s for 0.5 s ahead of z 10; the slot follows it from z 6 to z 8, 12 units away
    expect(squad.predicted[1]).toBeCloseTo(12, 6);
    expect(intent.direction[1]).toBeCloseTo(1, 6);
    expect(intent.gait).toBe('sprint');
  });

  it('takes the scheme for the squad’s size, a follower joining at once', async () => {
    await world.updateRender(1 / 60);
    expect(squad.scheme).toBe(SETTING.schemes[0]);
    const [other] = character([3, 0, -3]);
    other.addComponent(
      world.createComponent(SquadFollowerComponent, { leader: leaderId, speeds: SPEEDS }),
    );
    await world.updateRender(1 / 60);
    expect(squad.scheme).toBe(SETTING.schemes[1]);
    // The one at +X takes the slot toward +X
    expect(squad.slotOf.get(other.id)).toBe(0);
  });
});
