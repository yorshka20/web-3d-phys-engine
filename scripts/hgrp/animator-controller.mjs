/**
 * The Animators of an exported host folder (`<actor>/`, `_weapons/<model>/`, `_vfx/`) and the
 * state machines they run, read from `animator/index.json` and its controller files (export
 * README "Animator state machines"). The client sets parameters and plays states by full path
 * on the character's Animator and every prop's alike; each Animator then plays the clip of its
 * own state of that path.
 *
 * Returns one row per Animator: `{ host, mount, effect, gameObject, controller, defaultState,
 * clips, parameters, states, anyState }`, where `host` is the index's kind (`model`, `deco`,
 * `staticWeapon`, `weapon`, `worldWeapon`, `effect`), `mount` the attachment row it runs on (null for the
 * model), `effect` the effect prefab (an effect's own Animator), `gameObject` the name of the
 * object the Animator sits on (its clips' bindings are relative to it), `controller` the
 * controller's file name without extension, `defaultState` the full path of the state its first
 * layer enters when it starts, `clips` the folder (relative to `hostDir`) of its exported clips
 * (a `manifest.json` and the clip files), `parameters` its parameters as
 * `{ name, hash, type, default }`, and `states` every state of every
 * layer as `{ layer, fullPath, clip, loop, speed, effects, transitions }`: `clip` the clip the
 * state's motion plays on this Animator (an override controller's swap applied; null for a state
 * without a motion), `effects` the AnimatorBehaviourPlayEffect items the state spawns on entry,
 * verbatim, `transitions` the state's own transitions in the order Unity tries them
 * (readTransition); `anyState` every layer's AnyState transitions as `{ layer, ...transition }`.
 * A host without an Animator (`controller: null`) is left out. Returns [] when the folder has no
 * `animator/`.
 */

import fs from 'node:fs';
import path from 'node:path';

// The export wraps every serialized struct in `{ data }`
const unwrap = (value) =>
  value && typeof value === 'object' && 'data' in value ? value.data : value;

export function readAnimators(hostDir) {
  const indexFile = path.join(hostDir, 'animator', 'index.json');
  if (!fs.existsSync(indexFile)) return [];
  const index = JSON.parse(fs.readFileSync(indexFile, 'utf8'));
  const controllers = new Map();
  const rows = [];
  for (const animator of index.animators ?? []) {
    if (animator.host === 'effectAnimation') {
      rows.push(effectAnimationRow(animator));
      continue;
    }
    if (!animator.controller) continue;
    let controller = controllers.get(animator.controller);
    if (!controller) {
      controller = readController(path.join(hostDir, animator.controller));
      controllers.set(animator.controller, controller);
    }
    const swap = new Map(
      (animator.override?.clips ?? []).map(({ original, override }) => [original, override]),
    );
    rows.push({
      host: animator.host,
      mount: animator.mount ?? null,
      effect: animator.effect ?? null,
      gameObject: animator.gameObjectName ?? null,
      controller: controller.name,
      defaultState: controller.defaultState,
      clips: animator.clips ?? null,
      parameters: controller.parameters,
      anyState: controller.anyState,
      states: controller.states.map((state) => ({
        ...state,
        clip: state.clip === null ? null : (swap.get(state.clip) ?? state.clip),
      })),
    });
  }
  return rows;
}

// An effect's EffectAnimation (no controller): enabling its object plays the start clip, then
// the loop clip, looping, and the end clip once its effect finishes. As a row it is a
// controller whose default state plays the start clip; the loop and end clips are left out
// (no exported EffectAnimation has one).
function effectAnimationRow(animator) {
  const start = animator.play?.startClip ?? null;
  return {
    host: animator.host,
    mount: null,
    effect: animator.effect ?? null,
    gameObject: animator.gameObjectName ?? null,
    controller: null,
    defaultState: 'start',
    clips: animator.clips ?? null,
    parameters: [],
    anyState: [],
    states: [
      {
        layer: 0,
        fullPath: 'start',
        clip: start,
        loop: false,
        speed: 1,
        effects: [],
        transitions: [],
      },
    ],
    unsupported: [
      ...(animator.play?.loopClip ? ['effectAnimation:loopClip'] : []),
      ...(animator.play?.endClip ? ['effectAnimation:endClip'] : []),
    ],
  };
}

/**
 * One controller file: `{ name, parameters, states, anyState, defaultState }` (see readAnimators;
 * no override applied).
 */
export function readController(file) {
  const controller = JSON.parse(fs.readFileSync(file, 'utf8'));
  const behaviours = controller.m_StateMachineBehaviours ?? [];
  const byState = controller.behavioursByState ?? {};
  const states = [];
  const anyState = [];
  let defaultState = null;
  (controller.m_Controller?.m_StateMachineArray ?? []).forEach((machine, layer) => {
    if (layer === 0) {
      const { m_StateConstantArray: layerStates = [], m_DefaultState: index = 0 } = unwrap(machine);
      defaultState = unwrap(layerStates[index])?.m_FullPathIDName ?? null;
    }
    const selectors = (unwrap(machine).m_SelectorStateConstantArray ?? []).map(unwrap);
    for (const transition of unwrap(machine).m_AnyStateTransitionConstantArray ?? []) {
      anyState.push({ layer, ...readTransition(unwrap(transition), selectors) });
    }
    for (const wrapped of unwrap(machine).m_StateConstantArray ?? []) {
      const state = unwrap(wrapped);
      const fullPath = state.m_FullPathIDName;
      const tree = unwrap(state.m_BlendTreeConstantArray?.[0]);
      const node = unwrap(tree?.m_NodeArray?.[0]);
      states.push({
        layer,
        fullPath,
        clip: node?.clip ?? null,
        loop: !!state.m_Loop,
        speed: state.m_Speed ?? 1,
        effects: (byState[fullPath] ?? []).flatMap((i) => unwrap(behaviours[i])?._effects ?? []),
        transitions: (state.m_TransitionConstantArray ?? []).map((transition) =>
          readTransition(unwrap(transition), selectors),
        ),
      });
    }
  });
  const parameters = (controller.parameters ?? []).map(({ name, hash, type, default: value }) => ({
    name,
    hash,
    type,
    default: value,
  }));
  return { name: path.basename(file, '.json'), parameters, states, anyState, defaultState };
}

// A transition's destination is a state, or a selector node (a sub-machine's entry or exit),
// which leads on through its own transitions; such a hop is followed to the state its
// unconditional transition reaches (null when none does: the choice then rests on parameters).
function destinationOf(destination, selectors, seen = new Set()) {
  if (!destination) return null;
  if (destination.fullPath) return destination.fullPath;
  const index = destination.selector;
  if (index === undefined || seen.has(index)) return null;
  seen.add(index);
  const onward = (selectors[index]?.m_TransitionConstantArray ?? [])
    .map(unwrap)
    .find((transition) => (transition.m_ConditionConstantArray ?? []).length === 0);
  return onward ? destinationOf(onward.destination, selectors, seen) : null;
}

/**
 * One transition as `{ destination, conditions, hasExitTime, exitTime, duration, fixedDuration,
 * offset }`: `destination` the full path of the state it enters (selectors followed), every
 * condition `{ mode, parameter, threshold }` must hold, `exitTime` is normalized state time,
 * `duration` in seconds when `fixedDuration`, else normalized.
 */
function readTransition(transition, selectors) {
  return {
    destination: destinationOf(transition.destination, selectors),
    conditions: (transition.m_ConditionConstantArray ?? []).map(unwrap).map((condition) => ({
      mode: condition.conditionMode,
      parameter: condition.m_EventIDName,
      threshold: condition.m_EventThreshold,
    })),
    hasExitTime: !!transition.m_HasExitTime,
    exitTime: transition.m_ExitTime ?? 0,
    duration: transition.m_TransitionDuration ?? 0,
    fixedDuration: !!transition.m_HasFixedDuration,
    offset: transition.m_TransitionOffset ?? 0,
  };
}
