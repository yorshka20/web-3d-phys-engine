import { beforeEach, describe, expect, it } from 'vitest';
import { testTuning } from '../../systems/movement/__tests__/tuning';
import { CharacterMovementComponent } from '../../components/movement/CharacterMovementComponent';
import { MoveIntentComponent } from '../../components/movement/MoveIntentComponent';
import { PlayerControlComponent } from '../../components/movement/PlayerControlComponent';
import {
  type FollowSpeeds,
  SquadComponent,
  type SquadSetting,
} from '../../components/movement/SquadComponent';
import { SquadFollowerComponent } from '../../components/movement/SquadFollowerComponent';
import {
  SquadMemberComponent,
  type SquadRoles,
} from '../../components/movement/SquadMemberComponent';
import type { Entity } from '../../core/ecs/Entity';
import { World } from '../../core/ecs/World';
import { switchSquadLeader } from '../controlledCharacter';

const SETTING: SquadSetting = {
  schemes: [[{ angle: 180, radius: 2 }]],
  slotRefreshInterval: 0.5,
  inPosTolerance: 0.5,
  loosePosTolerance: 2.5,
  teleportDis: 20,
  changeGaitDis: 3,
  predictedTime: 0.5,
  speedRecordTime: 0.5,
  gaitChangeCD: 0.5,
};
const range = { minDistance: 0, maxDistance: 1, speedCurve: () => 1 };
const SPEEDS: FollowSpeeds = { walk: range, run: range, sprint: range };

describe('switchSquadLeader', () => {
  let world: World;

  const member = (roles: SquadRoles, leader?: Entity): Entity => {
    const entity = world.createEntity('object');
    entity.addComponent(
      world.createComponent(CharacterMovementComponent, {
        tuning: leader ? roles.follow : roles.lead,
      }),
    );
    entity.addComponent(world.createComponent(MoveIntentComponent, {}));
    entity.addComponent(world.createComponent(SquadMemberComponent, roles));
    entity.addComponent(
      leader
        ? world.createComponent(SquadFollowerComponent, { leader: leader.id, speeds: SPEEDS })
        : world.createComponent(PlayerControlComponent, {}),
    );
    world.addEntity(entity);
    return entity;
  };
  const roles = (): SquadRoles => ({
    lead: testTuning({ acceleration: { walk: 1, run: 1, sprint: 1 } }),
    follow: testTuning({ acceleration: { walk: 2, run: 2, sprint: 2 } }),
    speeds: SPEEDS,
  });

  beforeEach(() => {
    (World as unknown as { instance: World | null }).instance = null;
    world = new World();
  });

  it('hands the lead, the keys and the formation to the member, and the rest follow it', () => {
    const [aRoles, bRoles, cRoles] = [roles(), roles(), roles()];
    const a = member(aRoles);
    a.addComponent(world.createComponent(SquadComponent, { setting: SETTING, unit: 1 }));
    const b = member(bRoles, a);
    const c = member(cRoles, a);
    a.getComponent<MoveIntentComponent>(MoveIntentComponent.componentName).attack = true;

    switchSquadLeader(world, b, 2);

    expect(b.hasComponent(PlayerControlComponent.componentName)).toBe(true);
    expect(b.hasComponent(SquadFollowerComponent.componentName)).toBe(false);
    const squad = b.getComponent<SquadComponent>(SquadComponent.componentName);
    expect(squad.setting).toBe(SETTING);
    expect(squad.unit).toBe(2);
    expect(
      b.getComponent<CharacterMovementComponent>(CharacterMovementComponent.componentName).tuning,
    ).toBe(bRoles.lead);

    expect(a.hasComponent(PlayerControlComponent.componentName)).toBe(false);
    expect(a.hasComponent(SquadComponent.componentName)).toBe(false);
    expect(
      a.getComponent<SquadFollowerComponent>(SquadFollowerComponent.componentName).leader,
    ).toBe(b.id);
    expect(
      a.getComponent<CharacterMovementComponent>(CharacterMovementComponent.componentName).tuning,
    ).toBe(aRoles.follow);
    // What the player asked of the old leader does not carry over
    expect(a.getComponent<MoveIntentComponent>(MoveIntentComponent.componentName).attack).toBe(
      false,
    );

    expect(
      c.getComponent<SquadFollowerComponent>(SquadFollowerComponent.componentName).leader,
    ).toBe(b.id);
  });

  it('leaves a member that already leads as it is', () => {
    const a = member(roles());
    a.addComponent(world.createComponent(SquadComponent, { setting: SETTING, unit: 1 }));
    member(roles(), a);
    switchSquadLeader(world, a, 1);
    expect(a.hasComponent(PlayerControlComponent.componentName)).toBe(true);
    expect(a.hasComponent(SquadComponent.componentName)).toBe(true);
  });
});
