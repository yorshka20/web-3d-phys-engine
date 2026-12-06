// A Unity AnimatorController's base layer, read into a pose graph. The cook writes the
// controller in two shapes — a character's Character Info controller (`animator.json`: exit-time
// transitions, props' clips over each state) and a world weapon's (`world/index.json`:
// parameters, conditions, AnyState) — and each is first put into one description, so the
// reading of transitions and conditions exists once.
import type { AnimatorState } from '@ecs/components/rendering/AnimatorStateComponent';
import type {
  AnimCompare,
  AnimCondition,
  AnimGraphDef,
  AnimNodeDef,
  AnimOverlayDef,
  AnimParamDef,
  AnimTransitionDef,
} from '@animation/graph/graph';
import type { AnimParamWrite } from '@animation/graph/program';
import type { HGRPAnimatorFile } from '../formats/animator';
import type { HGRPAnimatorParameterWrite } from '../formats/battle';
import type { HGRPAnimatorCondition, HGRPModelAnimator } from '../formats/world';

/** An Animator controller's base layer, whichever file it came from. */
export interface HGRPAnimatorController {
  name: string;
  entry: string;
  parameters: { name: string; type: string; default: number | boolean }[];
  // `clip` null: a state that plays nothing
  states: {
    path: string;
    clip: string | null;
    loop: boolean;
    speed: number;
    overlays: readonly AnimOverlayDef[];
  }[];
  // `from` '*' is AnyState
  transitions: {
    from: string;
    to: string;
    conditions: readonly HGRPAnimatorCondition[];
    exitTime?: number;
    duration: number;
    fixedDuration: boolean;
    offset: number;
  }[];
}

const COMPARE: Record<string, AnimCompare> = {
  Greater: '>',
  Less: '<',
  Equals: '==',
  NotEqual: '!=',
};

// The clips a state's props play over it, on the state's clock
function propOverlays(state: HGRPAnimatorFile['states'][number]): AnimOverlayDef[] {
  return state.props.flatMap(({ clip, loop, speed }) =>
    clip === null ? [] : [{ clip, loop, speed }],
  );
}

/** The Character Info controller; undefined when it names no entry state. */
export function characterInfoController(
  file: HGRPAnimatorFile,
): HGRPAnimatorController | undefined {
  if (!file.entry) return undefined;
  return {
    name: 'Character Info',
    entry: file.entry,
    parameters: [],
    states: file.states.map((state) => ({
      path: state.path,
      clip: state.clip,
      loop: state.loop,
      speed: state.speed,
      overlays: propOverlays(state),
    })),
    transitions: file.states.flatMap(({ path, next }) =>
      next
        ? [
            {
              from: path,
              to: next.state,
              conditions: [],
              exitTime: next.exitTime,
              duration: next.duration,
              fixedDuration: next.fixedDuration,
              offset: next.offset,
            },
          ]
        : [],
    ),
  };
}

/** The controller of a model with an Animator of its own (a world weapon, an entity model). */
export function modelController(name: string, animator: HGRPModelAnimator): HGRPAnimatorController {
  return {
    name,
    entry: animator.entry,
    parameters: animator.parameters,
    states: animator.states.map((state) => ({
      path: state.path,
      clip: state.clipName,
      loop: state.loop,
      speed: state.speed,
      overlays: [],
    })),
    transitions: animator.transitions,
  };
}

/**
 * The controller as a graph: its states, and its transitions with their conditions — a
 * duration not `fixedDuration` is a fraction of the state left; a transition to or from a
 * state the graph lacks is dropped.
 */
export function animatorGraph(controller: HGRPAnimatorController): AnimGraphDef {
  const params: Record<string, AnimParamDef> = {};
  const typeOf = new Map<string, string>();
  for (const parameter of controller.parameters) {
    typeOf.set(parameter.name, parameter.type);
    params[parameter.name] =
      parameter.type === 'Trigger'
        ? { type: 'trigger' }
        : parameter.type === 'Bool'
          ? { type: 'bool', default: parameter.default }
          : { type: 'float', default: parameter.default };
  }
  const states: Record<string, AnimNodeDef> = {};
  for (const state of controller.states) {
    states[state.path] =
      state.clip === null
        ? { kind: 'empty' }
        : {
            kind: 'clip',
            clip: state.clip,
            loop: state.loop,
            speed: state.speed,
            ...(state.overlays.length > 0 ? { overlays: state.overlays } : {}),
          };
  }
  const conditionOf = ({ mode, parameter, threshold }: HGRPAnimatorCondition): AnimCondition => {
    if (mode === 'If') {
      return typeOf.get(parameter) === 'Trigger'
        ? { trigger: parameter }
        : { param: parameter, op: '==', value: true };
    }
    if (mode === 'IfNot') return { param: parameter, op: '==', value: false };
    return { param: parameter, op: COMPARE[mode], value: threshold };
  };
  const transitions: AnimTransitionDef[] = controller.transitions
    .filter(({ from, to }) => to in states && (from === '*' || from in states))
    .map((transition) => ({
      from: transition.from,
      to: transition.to,
      when: transition.conditions.map(conditionOf),
      exitTime: transition.exitTime,
      duration: transition.duration,
      relative: !transition.fixedDuration,
      offset: transition.offset,
    }));
  return {
    name: controller.name,
    params,
    root: { kind: 'stateMachine', entry: controller.entry, states, transitions },
  };
}

/** The states of `animator.json` that play each clip, for AnimatorStateComponent. */
export function hgrpAnimatorStates(file: HGRPAnimatorFile): Map<string, AnimatorState[]> {
  const byClip = new Map<string, AnimatorState[]>();
  for (const state of file.states) {
    const list = byClip.get(state.clip) ?? [];
    list.push({
      path: state.path,
      clip: state.clip,
      loop: state.loop,
      speed: state.speed,
      layers: propOverlays(state),
      exit: state.next && {
        state: state.next.state,
        exitTime: state.next.exitTime,
        duration: state.next.duration,
        fixedDuration: state.next.fixedDuration,
        offset: state.next.offset,
      },
    });
    byClip.set(state.clip, list);
  }
  return byClip;
}

/**
 * A skill's write to a model's Animator parameter (named by its hash) as a write to the model's
 * graph, typed by the parameter as the controller declares it: a Bool write to a Trigger raises
 * it when true and lowers nothing when false (a trigger is a bool the transition consuming it
 * clears). Undefined, through `warn`, for a parameter the controller lacks.
 */
export function animatorParamWrite(
  animator: HGRPModelAnimator,
  write: HGRPAnimatorParameterWrite,
  warn: (message: string) => void,
): AnimParamWrite | undefined {
  const param = animator.parameters.find((candidate) => candidate.hash === write.hash);
  if (!param) {
    warn(`a skill writes Animator parameter ${write.hash}, not in its controller`);
    return undefined;
  }
  if (param.type === 'Trigger') {
    return write.value ? { kind: 'trigger', param: param.name } : undefined;
  }
  return { kind: 'set', param: param.name, value: write.value };
}
