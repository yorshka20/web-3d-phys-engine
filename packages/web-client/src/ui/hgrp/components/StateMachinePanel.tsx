import { Button, Slider } from '@radix-ui/themes';
import { Pause, Play, Video } from 'lucide-react';
import { useSyncExternalStore } from 'react';
import { getControlState, subscribeControlState } from '../controlState';
import { useWorkbench } from '../store';
import { TIME_SCALES, setTimeScale, toggleFreeCamera, toggleTimeStop } from '../store';
import { type Messages, useMessages } from '../messages';

// The locomotion's states by what they do, in the order a move goes through them; a state
// matches the first group whose prefix it starts with. A skill's states are named by its id
// (chr_<number>_<character>_<skill>), shown by the skill part
type GroupId = keyof Messages['stateMachine']['groups'];

const GROUPS: readonly { id: GroupId; prefixes: readonly string[] }[] = [
  { id: 'stand', prefixes: ['idle', 'turn_'] },
  { id: 'start', prefixes: ['start_'] },
  { id: 'move', prefixes: ['move'] },
  { id: 'pivot', prefixes: ['pivot_'] },
  { id: 'stop', prefixes: ['stop_'] },
  { id: 'jump', prefixes: ['jump_', 'fall_'] },
  { id: 'land', prefixes: ['land_'] },
  {
    id: 'action',
    prefixes: ['chr_', 'attack_', 'skill', 'ultimate', 'combo_skill', 'dodge_', 'dash_'],
  },
];
const SKILL_ID = /^chr_\d+_[^_]+_/;

interface Group {
  id: GroupId;
  // One chip per state, a skill's parts (and their jump copies) folded into its first state
  states: { name: string; label: string; parts: string[] }[];
}

// A skill's later parts are `<skill>_<n>`, a part a jump enters `<skill>_<n>@jump`
// (ACTION_STATES.part)
const PART = /^(.+)_(\d+)(@jump)?$/;

function groupStates(states: readonly string[]): Group[] {
  const groups: Group[] = GROUPS.map(({ id }) => ({ id, states: [] }));
  const other: Group = { id: 'other', states: [] };
  const known = new Set(states);
  const partsOf = new Map<string, string[]>();
  for (const name of states) {
    const base = PART.exec(name)?.[1];
    const owner = base !== undefined && known.has(base) ? base : name;
    partsOf.set(owner, [...(partsOf.get(owner) ?? []), name]);
  }
  for (const [name, parts] of partsOf) {
    const index = GROUPS.findIndex(({ prefixes }) => prefixes.some((p) => name.startsWith(p)));
    const group = index < 0 ? other : groups[index];
    // Within its group a state goes by the rest of its name
    const prefix = index < 0 ? '' : GROUPS[index].prefixes.find((p) => name.startsWith(p))!;
    const rest =
      prefix === 'chr_'
        ? name.replace(SKILL_ID, '').replaceAll('_', ' ')
        : prefix.endsWith('_')
          ? name.slice(prefix.length).replaceAll('_', ' ')
          : name;
    group.states.push({ name, label: rest || name, parts });
  }
  return [...groups, other].filter((group) => group.states.length > 0);
}

function formatParam(type: string, value: number, t: Messages['stateMachine']): string {
  if (type !== 'float') return value ? t.on : t.off;
  return value.toFixed(2);
}

/**
 * Control mode's column on the left edge: the locomotion state machine as it plays, and under
 * it the time stop, while time is stopped the free camera, and how fast time runs.
 */
export function StateMachinePanel() {
  const timeStopped = useWorkbench((state) => state.control.timeStopped);
  const freeCamera = useWorkbench((state) => state.control.freeCamera);
  const timeScale = useWorkbench((state) => state.control.timeScale);
  const scaleIndex = Math.max(
    0,
    TIME_SCALES.findIndex((scale) => scale >= timeScale),
  );
  const t = useMessages().stateMachine;
  return (
    <div className="hgrp-control-side">
      <StateMachineView />
      <div className="hgrp-time-panel hgrp-glass-panel">
        <div className="hgrp-time-controls">
          <Button
            size="1"
            variant="soft"
            color={timeStopped ? 'amber' : 'gray'}
            onClick={toggleTimeStop}
            aria-pressed={timeStopped}
          >
            {timeStopped ? <Play size={14} /> : <Pause size={14} />}
            {timeStopped ? t.resume : t.timeStop}
            <span className="hgrp-time-key">Z</span>
          </Button>
          <Button
            size="1"
            variant="soft"
            color={freeCamera ? 'amber' : 'gray'}
            onClick={toggleFreeCamera}
            disabled={!timeStopped}
            aria-pressed={freeCamera}
          >
            <Video size={14} />
            {freeCamera ? t.follow : t.freeCamera}
            <span className="hgrp-time-key">X</span>
          </Button>
        </div>
        <div className="hgrp-time-scale">
          <span className="hgrp-time-scale-label">
            {t.timeScale}
            <span className="hgrp-time-scale-value hgrp-mono">{timeScale}×</span>
            <span className="hgrp-time-scale-keys" title={t.timeScaleKeys}>
              <kbd className="hgrp-kbd hgrp-kbd-small">[</kbd>
              <kbd className="hgrp-kbd hgrp-kbd-small">]</kbd>
            </span>
          </span>
          <Slider
            size="1"
            min={0}
            max={TIME_SCALES.length - 1}
            step={1}
            value={[scaleIndex]}
            onValueChange={([index]) => setTimeScale(TIME_SCALES[index])}
            aria-label={t.timeScale}
          />
        </div>
      </div>
    </div>
  );
}

function StateMachineView() {
  const view = useSyncExternalStore(subscribeControlState, getControlState);
  const t = useMessages().stateMachine;
  if (!view) return null;
  const fading = view.fading;
  return (
    <aside className="hgrp-statemachine hgrp-glass-panel">
      <div className="hgrp-statemachine-now hgrp-mono">
        <span className="hgrp-statemachine-current">{view.current}</span>
        <span className="hgrp-statemachine-muted">{view.elapsed.toFixed(2)}s</span>
        {fading && (
          <span className="hgrp-statemachine-muted">
            ← {fading.from ?? t.blend} {Math.round(fading.progress * 100)}%
          </span>
        )}
      </div>
      <div className="hgrp-statemachine-clip hgrp-mono hgrp-statemachine-muted" title={view.clip}>
        {view.clip ?? '—'} @ {view.clipTime.toFixed(2)}s
      </div>
      {groupStates(view.states).map((group) => (
        <div key={group.id} className="hgrp-statemachine-group">
          <span className="hgrp-statemachine-group-title">{t.groups[group.id]}</span>
          <div className="hgrp-statemachine-chips">
            {group.states.map(({ name, label, parts }) => {
              const current = parts.includes(view.current);
              const fadingOut =
                !current && fading?.from !== undefined && parts.includes(fading.from);
              const part = current && parts.length > 1 ? parts.indexOf(view.current) : -1;
              return (
                <span
                  key={name}
                  className="hgrp-statemachine-chip hgrp-mono"
                  data-current={current || undefined}
                  data-fading={fadingOut || undefined}
                  title={parts.join('\n')}
                  style={fadingOut ? { opacity: 1 - 0.6 * fading.progress } : undefined}
                >
                  {label}
                  {part > 0 && (
                    <span className="hgrp-statemachine-muted">
                      {' '}
                      {view.current.slice(name.length + 1)}
                    </span>
                  )}
                </span>
              );
            })}
          </div>
        </div>
      ))}
      <div className="hgrp-statemachine-params hgrp-mono">
        {view.params.map(({ name, type, value }) => (
          <span key={name} className="hgrp-statemachine-param">
            <span className="hgrp-statemachine-muted">{name}</span>
            {formatParam(type, value, t)}
          </span>
        ))}
      </div>
    </aside>
  );
}
