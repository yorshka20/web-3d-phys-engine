import { useSyncExternalStore } from 'react';
import { getControlState, subscribeControlState } from '../controlState';

// The locomotion's states by what they do, in the order a move goes through them; a state
// matches the first group whose prefix it starts with
const GROUPS: readonly { title: string; prefixes: readonly string[] }[] = [
  { title: 'Stand', prefixes: ['idle', 'turn_'] },
  { title: 'Start', prefixes: ['start_'] },
  { title: 'Move', prefixes: ['move'] },
  { title: 'Pivot', prefixes: ['pivot_'] },
  { title: 'Stop', prefixes: ['stop_'] },
  { title: 'Jump', prefixes: ['jump_', 'fall_'] },
  { title: 'Land', prefixes: ['land_'] },
  { title: 'Action', prefixes: ['attack_', 'skill', 'ultimate', 'combo_skill', 'dodge_', 'dash_'] },
];

interface Group {
  title: string;
  states: { name: string; label: string }[];
}

function groupStates(states: readonly string[]): Group[] {
  const groups: Group[] = GROUPS.map(({ title }) => ({ title, states: [] }));
  const other: Group = { title: 'Other', states: [] };
  for (const name of states) {
    const index = GROUPS.findIndex(({ prefixes }) => prefixes.some((p) => name.startsWith(p)));
    const group = index < 0 ? other : groups[index];
    // Within its group a state goes by the rest of its name
    const prefix = index < 0 ? '' : GROUPS[index].prefixes.find((p) => name.startsWith(p))!;
    const rest = prefix.endsWith('_') ? name.slice(prefix.length).replaceAll('_', ' ') : name;
    group.states.push({ name, label: rest || name });
  }
  return [...groups, other].filter((group) => group.states.length > 0);
}

function formatParam(type: string, value: number): string {
  if (type !== 'float') return value ? 'on' : 'off';
  return value.toFixed(2);
}

/** Control mode's panel on the left edge: the locomotion state machine as it plays. */
export function StateMachinePanel() {
  const view = useSyncExternalStore(subscribeControlState, getControlState);
  if (!view) return null;
  const fading = view.fading;
  return (
    <aside className="hgrp-statemachine hgrp-glass-panel">
      <div className="hgrp-statemachine-now hgrp-mono">
        <span className="hgrp-statemachine-current">{view.current}</span>
        <span className="hgrp-statemachine-muted">{view.elapsed.toFixed(2)}s</span>
        {fading && (
          <span className="hgrp-statemachine-muted">
            ← {fading.from ?? 'blend'} {Math.round(fading.progress * 100)}%
          </span>
        )}
      </div>
      <div className="hgrp-statemachine-clip hgrp-mono hgrp-statemachine-muted" title={view.clip}>
        {view.clip ?? '—'} @ {view.clipTime.toFixed(2)}s
      </div>
      {groupStates(view.states).map((group) => (
        <div key={group.title} className="hgrp-statemachine-group">
          <span className="hgrp-statemachine-group-title">{group.title}</span>
          <div className="hgrp-statemachine-chips">
            {group.states.map(({ name, label }) => {
              const current = name === view.current;
              const fadingOut = !current && fading?.from === name;
              return (
                <span
                  key={name}
                  className="hgrp-statemachine-chip hgrp-mono"
                  data-current={current || undefined}
                  data-fading={fadingOut || undefined}
                  title={name}
                  style={fadingOut ? { opacity: 1 - 0.6 * fading.progress } : undefined}
                >
                  {label}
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
            {formatParam(type, value)}
          </span>
        ))}
      </div>
    </aside>
  );
}
