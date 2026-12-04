import type { AnimCondition, AnimGraphDef, AnimNodeDef, AnimTransitionDef } from '../graph/graph';

/**
 * A humanoid locomotion graph, built from a clip set (LocomotionSet) by the roles its clips
 * play: gait cycles, starts, stops, turns on the spot, pivots, jumps. The rules follow the
 * clips' own curves (Unity Animator parameters the game authors on its locomotion clips):
 * the phase curve keeps feet in step across states, the foot mark picks the foot a jump goes
 * off, and the block curve holds a clip until it may hand over.
 */

export type LocomotionGait = 'walk' | 'run' | 'sprint';
export type LocomotionFoot = 'l' | 'r';
// The speed a jump takes off or lands at: a stand's, or a gait's
export type JumpKind = 'idle' | LocomotionGait;

// A clip and the foot mark it begins on (its FOOT_CURVE at 0; undefined where it carries none)
export interface FootedClip {
  clip: string;
  foot: number | undefined;
}

/**
 * The clips of a locomotion set by the role each plays, by clip name. A role the set lacks is
 * left out (an empty list, a missing key); the stand, the cycles and a start of each gait are
 * required.
 */
export interface LocomotionSet {
  idle: string;
  // The in-place cycles, blended by ground speed in step
  cycles: Readonly<Record<LocomotionGait, string>>;
  // Each gait's starts out of a stand, by the turn toward the asked direction they are
  // animated for (radians, positive to the left)
  starts: Readonly<Record<LocomotionGait, readonly { clip: string; turn: number }[]>>;
  // Each gait's stops, one per foot it plants
  stops: Readonly<Record<LocomotionGait, readonly string[]>>;
  // The turns on the spot by the turn they are animated for (radians, positive to the left),
  // ascending
  turns: readonly { clip: string; at: number }[];
  // The turns about on the move toward each side: a walk's, and the one for a run or sprint
  pivots: Partial<Record<'walk' | 'sprint', Partial<Record<LocomotionFoot, string>>>>;
  // The suffix foot of a jump's clips is the leg it holds up through the flight
  jumps: {
    starts: Partial<Record<JumpKind, Partial<Record<LocomotionFoot, FootedClip>>>>;
    falls: Partial<Record<LocomotionFoot, string>>;
    lands: Partial<Record<JumpKind, Partial<Record<LocomotionFoot, FootedClip>>>>;
  };
}

/** The graph's parameters, as LocomotionAnimComponent names them for LocomotionAnimSystem. */
export const LOCOMOTION_PARAMS = {
  speed: 'speed',
  moving: 'moving',
  turn: 'turn',
  gait: 'gait',
  jumping: 'jumping',
} as const;
export const TURN_IN_PLACE_PARAMS = {
  face: 'face',
  angleA: 'turnA',
  angleB: 'turnB',
  onA: 'turnOnA',
  again: 'turnAgain',
} as const;

const GAITS = ['walk', 'run', 'sprint'] as const;
const FEET = ['l', 'r'] as const;
// The clips' numbering of the gaits (their GaitMark curve); LocomotionAnimSystem's too
const GAIT_MARK: Record<LocomotionGait, number> = { walk: 1, run: 2, sprint: 3 };
// The phase curve the gait cycles, starts and stops carry: 0 → 1 over a cycle, from the left
// foot's step
const PHASE_CURVE = 'SG_TimeRef';
// The curve marking which foot a clip stands on (its sign); a jump start begins on its own
export const FOOT_CURVE = 'SG_FootMark';
// Held at 1 while a clip must play on, 0 once it may hand over
const BLOCK_CURVE = 'BlockTransition';
// Raised while a turn just entered may still take a new angle; another turn follows only
// after it
const NEW_TURN_CURVE = 'isDuringNewTurnInsitu';
// A stand turns toward a way to face further off than this; nearer, it stays as it is (the
// client's least angle a turn chains on)
const TURN_ABOVE = (20 * Math.PI) / 180;
// Moving, an asked direction further off the facing than this turns about with a pivot; the
// client's threshold (CharacterPivotComponentData.minPivotAngle) is not exported
const PIVOT_ABOVE = (3 * Math.PI) / 4;
// A walk's pivot has turned about by half its length and walks on in step from there
const WALK_PIVOT_EXIT = 0.5;
// Crossfade lengths, seconds
const START_BLEND = 0.15;
const CYCLE_BLEND = 0.2;
const SETTLE_BLEND = 0.3;
// A start hands over to the cycle, and a stop settles into the stand, this far through
const START_EXIT = 0.9;
const STOP_EXIT = 0.9;
// A jump's start goes into the fall this far through, if the character is still in the air
const JUMP_EXIT = 0.9;

/**
 * The locomotion state machine of a clip set: stand, start, move, stop, jump. `jumps` and
 * `turns` are whether the set can jump and turn on the spot. The parameters are
 * LOCOMOTION_PARAMS and TURN_IN_PLACE_PARAMS, which LocomotionAnimSystem drives.
 *
 * - **idle** stands; asked to move, it starts in the asked gait toward the asked direction;
 *   asked to face further off than TURN_ABOVE (a tapped direction), it turns on the spot.
 * - **turn_a / turn_b** turn on the spot (the set's turns blended by the turn's angle, its root motion
 *   warped onto it), alternately, so that a turn can follow one that has not faded out yet
 *   when the way to face moves on; once it stops blocking it starts as the stand does when
 *   asked to move, and settles into the stand at its end.
 * - **start_<gait>_<i>** steps off (the set's starts, the nearest turn), moved by the code; near its end it hands over to
 *   the cycle in step, or stops if let go.
 * - **move** is the gait cycles blended by speed, in step (the stand at 0, so slowing below a
 *   walk eases into it); let go, it stops in the gait it is closest to, or settles to the stand
 *   when barely moving.
 * - **pivot_<kind>_<side>** turns about while moving, or stopping, asked further off than
 *   PIVOT_ABOVE: a walk's pivot at a walk, the sprint's above it; it goes on into the cycle
 *   in step, or stops if let go.
 * - **stop_<gait>** brakes on the foot the cycle stands on (a select of the gait's stops,
 *   entered in step), carried by its root motion; it settles into the stand, or goes back to
 *   the cycle when asked to move again. A gait without stops of its own stops with the next
 *   slower gait's.
 * - **jump_<kind>_<foot>** takes off from any state on the ground, the kind nearest the
 *   ground speed, off the foot the source stands on (its foot mark, where it has one); held in
 *   the air it goes into **fall_<foot>**, and back on the ground into **land_<kind>_<foot>**,
 *   which hands over to the cycle in step once it stops blocking, or settles into the stand.
 */
export function locomotionGraph(
  name: string,
  set: LocomotionSet,
  gaitSpeeds: Readonly<Record<LocomotionGait, number>>,
): { graph: AnimGraphDef; jumps: boolean; turns: boolean } {
  const states: Record<string, AnimNodeDef> = {
    idle: { kind: 'clip', clip: set.idle },
    move: {
      kind: 'blend1d',
      param: LOCOMOTION_PARAMS.speed,
      sync: PHASE_CURVE,
      children: [
        { at: 0, node: { kind: 'clip', clip: set.idle } },
        ...GAITS.map((gait) => ({
          at: gaitSpeeds[gait],
          node: { kind: 'clip', clip: set.cycles[gait] } as const,
        })),
      ],
    },
  };
  const transitions: AnimTransitionDef[] = [];
  const moving = { param: LOCOMOTION_PARAMS.moving, op: '==', value: true } as const;
  const still = { param: LOCOMOTION_PARAMS.moving, op: '==', value: false } as const;
  const released = { curve: BLOCK_CURVE, op: '<', value: 0.5 } as const;

  const turnStates = turnInPlaceStates(set, states, transitions, still);

  // Each gait's stop state, or the next slower gait's where it has none
  const stopOf = {} as Record<LocomotionGait, string>;
  for (const gait of GAITS) {
    const stops = set.stops[gait];
    if (stops.length > 0) {
      stopOf[gait] = `stop_${gait}`;
      states[stopOf[gait]] = {
        kind: 'select',
        children: stops.map((name) => ({ kind: 'clip', clip: name, loop: false })),
      };
    } else {
      const slower = GAITS[GAITS.indexOf(gait) - 1];
      if (!slower) throw new Error(`${name}: no ${gait} stop`);
      stopOf[gait] = stopOf[slower];
    }
  }

  for (const gait of GAITS) {
    const starts = set.starts[gait];
    if (starts.length === 0) throw new Error(`${name}: no ${gait} start`);
    starts.forEach((start, i) => {
      const state = `start_${gait}_${i}`;
      states[state] = { kind: 'clip', clip: start.clip, loop: false };
      // The asked turn falls in this start's share: nearer its turn than any other's
      const when: AnimCondition[] = [
        moving,
        { param: LOCOMOTION_PARAMS.gait, op: '==', value: GAIT_MARK[gait] },
      ];
      for (const other of starts) {
        if (other === start) continue;
        const border = (start.turn + other.turn) / 2;
        when.push({
          param: LOCOMOTION_PARAMS.turn,
          op: other.turn > start.turn ? '<' : '>=',
          value: border,
        });
      }
      transitions.push(
        { from: 'idle', to: state, when, duration: START_BLEND },
        ...turnStates.map((from) => ({
          from,
          to: state,
          when: [...when, released],
          duration: START_BLEND,
        })),
        { from: state, to: 'move', exitTime: START_EXIT, duration: CYCLE_BLEND, sync: PHASE_CURVE },
        { from: state, to: stopOf[gait], when: [still], duration: CYCLE_BLEND, sync: PHASE_CURVE },
      );
    });
  }

  // Let go in the cycle: settle when barely moving, else stop in the nearest gait
  transitions.push({
    from: 'move',
    to: 'idle',
    when: [still, { param: LOCOMOTION_PARAMS.speed, op: '<', value: gaitSpeeds.walk / 2 }],
    duration: SETTLE_BLEND,
  });
  GAITS.forEach((gait, i) => {
    const when: AnimCondition[] = [still];
    const slower = GAITS[i - 1];
    const faster = GAITS[i + 1];
    if (slower) {
      when.push({
        param: LOCOMOTION_PARAMS.speed,
        op: '>=',
        value: (gaitSpeeds[slower] + gaitSpeeds[gait]) / 2,
      });
    }
    if (faster) {
      when.push({
        param: LOCOMOTION_PARAMS.speed,
        op: '<',
        value: (gaitSpeeds[gait] + gaitSpeeds[faster]) / 2,
      });
    }
    transitions.push({
      from: 'move',
      to: stopOf[gait],
      when,
      duration: CYCLE_BLEND,
      sync: PHASE_CURVE,
    });
  });
  for (const stop of new Set(Object.values(stopOf))) {
    transitions.push(
      { from: stop, to: 'move', when: [moving], duration: CYCLE_BLEND, sync: PHASE_CURVE },
      { from: stop, to: 'idle', exitTime: STOP_EXIT, duration: SETTLE_BLEND },
    );
  }

  pivotStates(set, gaitSpeeds, stopOf, states, transitions);

  const grounded = Object.keys(states);
  const jumps = jumpStates(set, gaitSpeeds, grounded, stopOf, states, transitions);

  return {
    graph: {
      name,
      params: {
        [LOCOMOTION_PARAMS.speed]: { type: 'float' },
        [LOCOMOTION_PARAMS.moving]: { type: 'bool' },
        [LOCOMOTION_PARAMS.turn]: { type: 'float' },
        [LOCOMOTION_PARAMS.gait]: { type: 'float' },
        [LOCOMOTION_PARAMS.jumping]: { type: 'bool' },
        [TURN_IN_PLACE_PARAMS.face]: { type: 'float' },
        [TURN_IN_PLACE_PARAMS.angleA]: { type: 'float' },
        [TURN_IN_PLACE_PARAMS.angleB]: { type: 'float' },
        [TURN_IN_PLACE_PARAMS.onA]: { type: 'bool' },
        [TURN_IN_PLACE_PARAMS.again]: { type: 'bool' },
      },
      root: { kind: 'stateMachine', entry: 'idle', states, transitions },
    },
    jumps,
    turns: turnStates.length > 0,
  };
}

/**
 * Adds the turn on the spot's two states and their transitions among themselves and to the
 * stand (see locomotionGraph), and returns their names; none where the set has no turn.
 */
function turnInPlaceStates(
  set: LocomotionSet,
  states: Record<string, AnimNodeDef>,
  transitions: AnimTransitionDef[],
  still: AnimCondition,
): string[] {
  const children = set.turns.map(({ clip, at }) => ({
    at,
    node: { kind: 'clip', clip, loop: false } as const,
  }));
  if (children.length === 0) return [];
  const pair = [
    { state: 'turn_a', angle: TURN_IN_PLACE_PARAMS.angleA, onA: false },
    { state: 'turn_b', angle: TURN_IN_PLACE_PARAMS.angleB, onA: true },
  ];
  for (const [i, { state, angle, onA }] of pair.entries()) {
    states[state] = { kind: 'blend1d', param: angle, children };
    // The stand enters the state the last turn did not play in
    const next = { param: TURN_IN_PLACE_PARAMS.onA, op: '==', value: onA } as const;
    for (const side of [
      { param: TURN_IN_PLACE_PARAMS.face, op: '>', value: TURN_ABOVE },
      { param: TURN_IN_PLACE_PARAMS.face, op: '<', value: -TURN_ABOVE },
    ] as const) {
      transitions.push({
        from: 'idle',
        to: state,
        when: [still, next, side],
        duration: START_BLEND,
      });
    }
    transitions.push(
      {
        from: state,
        to: pair[1 - i].state,
        when: [
          still,
          { param: TURN_IN_PLACE_PARAMS.again, op: '==', value: true },
          { curve: NEW_TURN_CURVE, op: '<', value: 0 },
        ],
        duration: START_BLEND,
      },
      { from: state, to: 'idle', exitTime: STOP_EXIT, duration: SETTLE_BLEND },
    );
  }
  return pair.map(({ state }) => state);
}

/**
 * Adds the jump's states and transitions to the locomotion (see locomotionGraph): into a
 * start from each of the `grounded` states, then fall and landing. False, adding nothing,
 * where the set lacks a start or a landing.
 */
function jumpStates(
  set: LocomotionSet,
  gaitSpeeds: Readonly<Record<LocomotionGait, number>>,
  grounded: readonly string[],
  stopOf: Readonly<Record<LocomotionGait, string>>,
  states: Record<string, AnimNodeDef>,
  transitions: AnimTransitionDef[],
): boolean {
  const speedOf = (kind: JumpKind) => (kind === 'idle' ? 0 : gaitSpeeds[kind]);
  // Each kind's clips by foot, of the kinds the set has any of
  const kinds = (table: LocomotionSet['jumps']['starts']) =>
    (Object.keys(table) as JumpKind[])
      .map((kind) => ({
        kind,
        clips: FEET.map((foot) => ({ foot, clip: table[kind]?.[foot] })).filter(
          (entry): entry is { foot: LocomotionFoot; clip: FootedClip } => entry.clip !== undefined,
        ),
      }))
      .filter((entry) => entry.clips.length > 0)
      .sort((a, b) => speedOf(a.kind) - speedOf(b.kind));
  const starts = kinds(set.jumps.starts);
  const lands = kinds(set.jumps.lands);
  if (starts.length === 0 || lands.length === 0) return false;

  const jumping = { param: LOCOMOTION_PARAMS.jumping, op: '==', value: true } as const;
  const down = { param: LOCOMOTION_PARAMS.jumping, op: '==', value: false } as const;
  // The speed band each kind takes: nearer its speed than its neighbours'
  const band = (list: readonly { kind: JumpKind }[], i: number): AnimCondition[] => {
    const when: AnimCondition[] = [];
    const [slower, faster] = [list[i - 1], list[i + 1]];
    const speed = speedOf(list[i].kind);
    if (slower) {
      when.push({
        param: LOCOMOTION_PARAMS.speed,
        op: '>=',
        value: (speedOf(slower.kind) + speed) / 2,
      });
    }
    if (faster) {
      when.push({
        param: LOCOMOTION_PARAMS.speed,
        op: '<',
        value: (speed + speedOf(faster.kind)) / 2,
      });
    }
    return when;
  };

  // Landings first: a landing is on the ground, and takes off again as the other states do
  const landings: { kind: JumpKind; foot: LocomotionFoot; state: string }[] = [];
  for (const { kind, clips } of lands) {
    for (const { foot, clip: land } of clips) {
      const state = `land_${kind}_${foot}`;
      states[state] = { kind: 'clip', clip: land.clip, loop: false };
      landings.push({ kind, foot, state });
    }
  }

  // Taking off comes before anything else a state on the ground may do
  const takeoffs: AnimTransitionDef[] = [];
  const airborne: { state: string; foot: LocomotionFoot }[] = [];
  starts.forEach(({ kind, clips }, i) => {
    const when = [jumping, ...band(starts, i)];
    for (const { foot, clip: start } of clips) {
      const state = `jump_${kind}_${foot}`;
      states[state] = { kind: 'clip', clip: start.clip, loop: false };
      airborne.push({ state, foot });
    }
    for (const from of [...grounded, ...landings.map((landing) => landing.state)]) {
      // Off the foot the source stands on, where both feet have a start and the source and
      // starts carry the foot mark; else the first start there is
      if (clips.length > 1) {
        for (const { foot, clip: start } of clips) {
          if (!start.foot) continue;
          takeoffs.push({
            from,
            to: `jump_${kind}_${foot}`,
            when: [...when, { curve: FOOT_CURVE, op: start.foot > 0 ? '>' : '<', value: 0 }],
            duration: START_BLEND,
          });
        }
      }
      takeoffs.push({ from, to: `jump_${kind}_${clips[0].foot}`, when, duration: START_BLEND });
    }
  });
  transitions.unshift(...takeoffs);

  for (const foot of FEET) {
    const fall = set.jumps.falls[foot];
    if (!fall) continue;
    const state = `fall_${foot}`;
    states[state] = { kind: 'clip', clip: fall };
    for (const start of airborne.filter((entry) => entry.foot === foot)) {
      transitions.push({
        from: start.state,
        to: state,
        exitTime: JUMP_EXIT,
        duration: CYCLE_BLEND,
      });
    }
    airborne.push({ state, foot });
  }

  lands.forEach(({ kind, clips }, i) => {
    const when = [down, ...band(lands, i)];
    // Onto the landing by the foot held up, or the kind's other where it lacks that one
    for (const { state, foot } of airborne) {
      const land = clips.find((entry) => entry.foot === foot) ?? clips[0];
      transitions.push({
        from: state,
        to: `land_${kind}_${land.foot}`,
        when,
        duration: START_BLEND,
      });
    }
  });
  // Once a landing stops blocking it goes on as the cycle does: into the cycle while asked to
  // move, else a landing that runs on stops in its gait, in step, and one from a stand settles
  for (const { kind, state } of landings) {
    const released = { curve: BLOCK_CURVE, op: '<', value: 0.5 } as const;
    transitions.push({
      from: state,
      to: 'move',
      when: [{ param: LOCOMOTION_PARAMS.moving, op: '==', value: true }, released],
      duration: CYCLE_BLEND,
      sync: PHASE_CURVE,
    });
    if (kind !== 'idle') {
      transitions.push({
        from: state,
        to: stopOf[kind],
        when: [{ param: LOCOMOTION_PARAMS.moving, op: '==', value: false }, released],
        duration: CYCLE_BLEND,
        sync: PHASE_CURVE,
      });
    }
    transitions.push({ from: state, to: 'idle', exitTime: STOP_EXIT, duration: SETTLE_BLEND });
  }
  return true;
}

/**
 * Adds the pivots and their transitions (see locomotionGraph): into one from the cycle, toward
 * the side asked, the kind by the speed band; out of it into the cycle or a stop, in step.
 */
function pivotStates(
  set: LocomotionSet,
  gaitSpeeds: Readonly<Record<LocomotionGait, number>>,
  stopOf: Readonly<Record<LocomotionGait, string>>,
  states: Record<string, AnimNodeDef>,
  transitions: AnimTransitionDef[],
): void {
  const moving = { param: LOCOMOTION_PARAMS.moving, op: '==', value: true } as const;
  const still = { param: LOCOMOTION_PARAMS.moving, op: '==', value: false } as const;
  const released = { curve: BLOCK_CURVE, op: '<', value: 0.5 } as const;
  const runBorder = (gaitSpeeds.walk + gaitSpeeds.run) / 2;
  const kinds = [
    {
      kind: 'walk' as const,
      gaits: ['walk'] as const,
      // Stopping, it still turns about down to a slower pace: the stop sheds speed fast
      stopping: [{ param: LOCOMOTION_PARAMS.speed, op: '>=', value: gaitSpeeds.walk / 4 }] as const,
      band: [
        { param: LOCOMOTION_PARAMS.speed, op: '>=', value: gaitSpeeds.walk / 2 },
        { param: LOCOMOTION_PARAMS.speed, op: '<', value: runBorder },
      ] as const,
    },
    {
      kind: 'sprint' as const,
      gaits: ['run', 'sprint'] as const,
      stopping: [{ param: LOCOMOTION_PARAMS.speed, op: '>=', value: gaitSpeeds.walk }] as const,
      band: [{ param: LOCOMOTION_PARAMS.speed, op: '>=', value: runBorder }] as const,
    },
  ];
  for (const { kind, gaits, band, stopping } of kinds) {
    for (const side of FEET) {
      const pivot = set.pivots[kind]?.[side];
      if (!pivot) continue;
      const state = `pivot_${kind}_${side}`;
      states[state] = { kind: 'clip', clip: pivot, loop: false };
      const away = {
        param: LOCOMOTION_PARAMS.turn,
        op: side === 'l' ? '>' : '<',
        value: (side === 'l' ? 1 : -1) * PIVOT_ABOVE,
      } as const;
      // A key turned the other way lets go of the first before it presses the second: the
      // cycle has begun to stop by then, and the stop turns about as the cycle would. Ahead
      // of the stop's own way back into the cycle
      for (const stop of new Set(gaits.map((gait) => stopOf[gait]))) {
        transitions.unshift({
          from: stop,
          to: state,
          when: [moving, away, ...stopping],
          duration: START_BLEND,
        });
      }
      transitions.push(
        { from: 'move', to: state, when: [moving, away, ...band], duration: START_BLEND },
        {
          from: state,
          to: stopOf[kind],
          when: [still, ...(kind === 'sprint' ? [released] : [])],
          duration: CYCLE_BLEND,
          sync: PHASE_CURVE,
        },
      );
      if (kind === 'walk') {
        transitions.push({
          from: state,
          to: 'move',
          exitTime: WALK_PIVOT_EXIT,
          duration: CYCLE_BLEND,
          sync: PHASE_CURVE,
        });
      } else {
        transitions.push(
          {
            from: state,
            to: 'move',
            when: [moving, released],
            duration: CYCLE_BLEND,
            sync: PHASE_CURVE,
          },
          {
            from: state,
            to: 'move',
            exitTime: START_EXIT,
            duration: CYCLE_BLEND,
            sync: PHASE_CURVE,
          },
        );
      }
    }
  }
}
