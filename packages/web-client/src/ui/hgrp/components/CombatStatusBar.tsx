import { useSyncExternalStore } from 'react';
import type { SkillKey } from '@ecs/components/combat/SkillSlotsComponent';
import { type CombatStatusEntry, getCombatStatus, subscribeCombatStatus } from '../combatStatus';
import { type Messages, useMessages } from '../messages';

// A skill id without its character prefix (chr_<number>_<character>_)
const SKILL_ID = /^chr_\d+_[^_]+_/;

function labelOf(entry: CombatStatusEntry, t: Messages['combatStatus']): string {
  if (entry.kind === 'key') {
    const skill = entry.skill?.replace(SKILL_ID, '').replaceAll('_', ' ');
    return `${t.keys[entry.id as SkillKey] ?? entry.id} → ${skill ?? '?'}`;
  }
  return entry.kind === 'pause' ? `${t.kinds.pause} · ${entry.id}` : entry.id;
}

function Clock({ entry, t }: { entry: CombatStatusEntry; t: Messages['combatStatus'] }) {
  if (entry.remaining === Infinity) return <span className="hgrp-status-time">∞</span>;
  return (
    <span className="hgrp-status-time">
      {entry.paused ? `${t.paused} · ` : ''}
      {entry.remaining.toFixed(1)}s
    </span>
  );
}

function fraction(entry: CombatStatusEntry): number {
  return entry.duration === Infinity
    ? 1
    : Math.max(0, Math.min(1, entry.remaining / entry.duration));
}

/**
 * The controlled character's combat status at the bottom middle: what its ultimate left on as a
 * bar running down, and the other states with a clock (modes, key changes, pauses) as chips.
 */
export function CombatStatusBar() {
  const view = useSyncExternalStore(subscribeCombatStatus, getCombatStatus);
  const t = useMessages().combatStatus;
  if (!view || (!view.ultimate && view.others.length === 0)) return null;
  const { ultimate, others } = view;
  return (
    <div className="hgrp-status" aria-label={t.ariaLabel}>
      {others.length > 0 && (
        <div className="hgrp-status-chips">
          {others.map((entry, index) => (
            <span
              key={`${entry.kind}:${entry.id}:${index}`}
              className={`hgrp-status-chip hgrp-glass-panel${entry.paused ? ' paused' : ''}`}
              title={`${t.kinds[entry.kind]}: ${entry.id}`}
            >
              <span className="hgrp-status-chip-label">{labelOf(entry, t)}</span>
              <Clock entry={entry} t={t} />
              <span
                className="hgrp-status-chip-fill"
                style={{ width: `${fraction(entry) * 100}%` }}
              />
            </span>
          ))}
        </div>
      )}
      {ultimate && (
        <div className={`hgrp-status-ultimate hgrp-glass-panel${ultimate.paused ? ' paused' : ''}`}>
          <div className="hgrp-status-row">
            <span className="hgrp-status-title">{t.ultimate}</span>
            <span className="hgrp-status-name">{labelOf(ultimate, t)}</span>
            <Clock entry={ultimate} t={t} />
          </div>
          <div className="hgrp-status-track">
            <div className="hgrp-status-fill" style={{ width: `${fraction(ultimate) * 100}%` }} />
          </div>
        </div>
      )}
    </div>
  );
}
