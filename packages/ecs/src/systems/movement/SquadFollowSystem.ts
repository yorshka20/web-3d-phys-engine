import { CharacterMovementComponent } from '../../components/movement/CharacterMovementComponent';
import { MoveIntentComponent } from '../../components/movement/MoveIntentComponent';
import { SquadComponent } from '../../components/movement/SquadComponent';
import { SquadFollowerComponent } from '../../components/movement/SquadFollowerComponent';
import { SystemPriorities } from '../../constants/systemPriorities';
import type { Entity } from '../../core/ecs/Entity';
import { System } from '../../core/ecs/System';
import { assignSlots, followGait, slotPosition } from './squad';

// Slower than this, in world units/s, the leader stands (the client's 1e-5 on its squared
// velocity)
const MOVING_SPEED = Math.sqrt(1e-5);

interface Member {
  entity: Entity;
  follower: SquadFollowerComponent;
  movement: CharacterMovementComponent;
  intent: MoveIntentComponent;
}

/**
 * Keeps each squad's followers with their leader, as the client's formation and follow AI do
 * (rules in ./squad): the formation's slots stand around the leader along its facing, shifted
 * to where it is heading; a follower stands until the leader gets loosePosTolerance away and
 * its slot inPosTolerance, then goes to its slot at the gait its distance asks for and stands
 * again once there. One too far behind is put on its slot. The slots are reassigned by angle
 * around the leader while it moves, so followers do not cross each other's paths.
 *
 * It reads the leader's movement as the last frame left it, as LocomotionAnimSystem does, and
 * the leader's intent for this frame (its gait), so it runs after PlayerControlSystem.
 */
export class SquadFollowSystem extends System {
  constructor() {
    super('SquadFollowSystem', SystemPriorities.SQUAD_FOLLOW, 'render');
  }

  update(deltaTime: number): void {
    const squads = new Map<string, Member[]>();
    for (const entity of this.world.getEntitiesWithComponents([
      SquadFollowerComponent,
      CharacterMovementComponent,
      MoveIntentComponent,
    ])) {
      const follower = entity.getComponent<SquadFollowerComponent>(
        SquadFollowerComponent.componentName,
      );
      const members = squads.get(follower.leader) ?? [];
      members.push({
        entity,
        follower,
        movement: entity.getComponent<CharacterMovementComponent>(
          CharacterMovementComponent.componentName,
        ),
        intent: entity.getComponent<MoveIntentComponent>(MoveIntentComponent.componentName),
      });
      squads.set(follower.leader, members);
    }
    for (const [leaderId, members] of squads) {
      const leader = this.world.getEntityById(leaderId);
      const squad = leader?.tryGetComponent(SquadComponent);
      const movement = leader?.tryGetComponent(CharacterMovementComponent);
      if (!squad || !movement?.ground) {
        for (const member of members) stand(member.intent);
        continue;
      }
      this.lead(squad, movement, leader!.tryGetComponent(MoveIntentComponent), members, deltaTime);
    }
  }

  private lead(
    squad: SquadComponent,
    leader: CharacterMovementComponent,
    leaderIntent: MoveIntentComponent | undefined,
    members: Member[],
    deltaTime: number,
  ): void {
    const { setting, unit } = squad;
    const center: [number, number] = [leader.ground![0], leader.ground![2]];
    const forward: [number, number] = [Math.sin(leader.yaw), Math.cos(leader.yaw)];
    const moving = Math.abs(leader.speed) > MOVING_SPEED;
    this.predict(squad, center, forward, leader.speed, deltaTime);
    const heading: [number, number] = [
      squad.predicted[0] - center[0],
      squad.predicted[1] - center[1],
    ];

    // A follower joining or leaving changes the scheme and takes a slot at once; the slots are
    // reassigned while the leader moves
    const schemes = setting.schemes;
    const scheme = schemes[Math.min(Math.max(members.length - 1, 0), schemes.length - 1)];
    const placed = members.filter((member) => member.movement.ground);
    const joined =
      scheme !== squad.scheme || placed.some(({ entity }) => !squad.slotOf.has(entity.id));
    squad.refreshIn -= deltaTime;
    if (joined || (moving && squad.refreshIn <= 0)) {
      squad.scheme = scheme;
      squad.refreshIn = setting.slotRefreshInterval;
      const reference: [number, number] =
        Math.hypot(heading[0], heading[1]) > 0 ? heading : forward;
      const slots = assignSlots(
        center,
        reference,
        placed.map(({ movement }) => [movement.ground![0], movement.ground![2]] as const),
        scheme,
      );
      squad.slotOf.clear();
      placed.forEach(({ entity }, index) => squad.slotOf.set(entity.id, slots[index]));
    }

    const leaderGait = leaderIntent?.gait ?? 'run';
    const predictedFromLeader = heading[0] ** 2 + heading[1] ** 2;
    for (const member of placed) {
      const slot = squad.scheme[squad.slotOf.get(member.entity.id) ?? -1];
      if (!slot) {
        stand(member.intent);
        continue;
      }
      const original = slotPosition(center, forward, slot, unit);
      const target: [number, number] = [original[0] + heading[0], original[1] + heading[1]];
      this.follow(member, center, target, leaderGait, predictedFromLeader, squad, deltaTime);
    }
  }

  // The leader's predicted position: its mean speed over the record, for predictedTime, along
  // its facing (AIManager._UpdateSpeedRecord)
  private predict(
    squad: SquadComponent,
    center: readonly [number, number],
    forward: readonly [number, number],
    speed: number,
    deltaTime: number,
  ): void {
    const { speedRecordTime, predictedTime } = squad.setting;
    const log = squad.speedLog;
    for (const record of log) record[0] += deltaTime;
    while (log.length > 0 && log[0][0] >= speedRecordTime) log.shift();
    log.push([0, Math.abs(speed)]);
    const mean = log.reduce((sum, [, recorded]) => sum + recorded, 0) / log.length;
    const ahead = mean * predictedTime;
    squad.predicted[0] = center[0] + forward[0] * ahead;
    squad.predicted[1] = center[1] + forward[1] * ahead;
  }

  private follow(
    { follower, movement, intent }: Member,
    center: readonly [number, number],
    target: readonly [number, number],
    leaderGait: MoveIntentComponent['gait'],
    predictedFromLeader: number,
    squad: SquadComponent,
    deltaTime: number,
  ): void {
    const { setting, unit } = squad;
    const ground = movement.ground!;
    const fromLeader = Math.hypot(ground[0] - center[0], ground[2] - center[1]);
    const toX = target[0] - ground[0];
    const toZ = target[1] - ground[2];
    const toSlot = Math.hypot(toX, toZ);

    if (fromLeader > setting.teleportDis * unit) {
      ground[0] = target[0];
      ground[2] = target[1];
      movement.speed = 0;
      movement.velocity[0] = movement.velocity[1] = 0;
      follower.following = false;
      stand(intent);
      return;
    }
    // Idle → follow only once the leader is loosePosTolerance away, so a follower near it
    // stands while the leader turns about; follow → idle once in place
    if (follower.following) {
      follower.following = toSlot > setting.inPosTolerance * unit;
    } else {
      follower.following =
        fromLeader >= setting.loosePosTolerance * unit && toSlot > setting.inPosTolerance * unit;
    }
    if (!follower.following) {
      stand(intent);
      return;
    }

    follower.gaitCooldown -= deltaTime;
    if (
      follower.leaderGait === undefined ||
      (follower.leaderGait !== leaderGait && follower.gaitCooldown <= 0)
    ) {
      follower.leaderGait = leaderGait;
      follower.gaitCooldown = setting.gaitChangeCD;
    }
    const { gait, speedScale } = followGait(
      {
        current: intent.gait,
        leaderGait: follower.leaderGait,
        distance: toSlot / unit,
        nearLeader: fromLeader <= setting.changeGaitDis * unit,
        targetFromLeader: (target[0] - center[0]) ** 2 + (target[1] - center[1]) ** 2,
        predictedFromLeader,
      },
      follower.speeds,
    );
    intent.direction[0] = toX / toSlot;
    intent.direction[1] = toZ / toSlot;
    intent.gait = gait;
    intent.speedScale = speedScale;
    intent.face[0] = intent.face[1] = 0;
  }
}

function stand(intent: MoveIntentComponent): void {
  intent.direction[0] = intent.direction[1] = 0;
  intent.speedScale = 1;
}
