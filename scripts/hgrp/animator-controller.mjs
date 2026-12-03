/**
 * The Animators of an exported host folder (`<actor>/`, `_weapons/<model>/`, `_vfx/`) and the
 * state machines they run, read from `animator/index.json` and its controller files (export
 * README "Animator state machines"). The client sets parameters and plays states by full path
 * on the character's Animator and every prop's alike; each Animator then plays the clip of its
 * own state of that path.
 *
 * Returns one row per Animator: `{ host, mount, effect, controller, parameters, states }`, where
 * `host` is
 * the index's kind (`model`, `deco`, `staticWeapon`, `weapon`, `effect`), `mount` the attachment
 * row it runs on (null for the model), `effect` the effect prefab (an effect's own Animator),
 * `controller` the controller's file name without extension, `parameters` its parameters as
 * `{ name, hash, type, default }`, and `states` every state of every
 * layer as `{ layer, fullPath, clip, loop, speed, effects }`: `clip` the clip the state's motion
 * plays on this Animator (an override controller's swap applied; null for a state without a
 * motion), `effects` the AnimatorBehaviourPlayEffect items the state spawns on entry, verbatim.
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
      controller: controller.name,
      parameters: controller.parameters,
      states: controller.states.map((state) => ({
        ...state,
        clip: state.clip === null ? null : (swap.get(state.clip) ?? state.clip),
      })),
    });
  }
  return rows;
}

/** One controller file: `{ name, parameters, states }` (see readAnimators; no override applied). */
export function readController(file) {
  const controller = JSON.parse(fs.readFileSync(file, 'utf8'));
  const behaviours = controller.m_StateMachineBehaviours ?? [];
  const byState = controller.behavioursByState ?? {};
  const states = [];
  (controller.m_Controller?.m_StateMachineArray ?? []).forEach((machine, layer) => {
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
      });
    }
  });
  const parameters = (controller.parameters ?? []).map(({ name, hash, type, default: value }) => ({
    name,
    hash,
    type,
    default: value,
  }));
  return { name: path.basename(file, '.json'), parameters, states };
}
