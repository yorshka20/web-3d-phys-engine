import { useCallback } from 'react';
import { useShallow } from 'zustand/react/shallow';
import type { SkillKey } from '@ecs/components/combat/SkillSlotsComponent';
import type { CombatStatusEntry, CombatStatusView } from '../combatStatus';
import { useCombatStatus } from './hooks';
import { type Messages, useMessages } from './messages';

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

type View = CombatStatusView | undefined;
const NONE: readonly string[] = [];
const selectUltimate = (view: View) => view?.ultimate;
const selectHasUltimate = (view: View) => view?.ultimate !== undefined;
// The chips' identities: the bar re-renders when a state comes or goes, not as clocks run
const selectOtherKeys = (view: View) =>
  view?.others.map((entry, index) => `${entry.kind}:${entry.id}:${index}`) ?? NONE;

/**
 * The controlled character's combat status at the bottom middle: what its ultimate left on as a
 * bar running down, and the other states with a clock (modes, key changes, pauses) as chips.
 */
export function CombatStatusBar() {
  const keys = useCombatStatus(useShallow(selectOtherKeys));
  const hasUltimate = useCombatStatus(selectHasUltimate);
  const t = useMessages().combatStatus;
  if (!hasUltimate && keys.length === 0) return null;
  return (
    <div className="hgrp-status" aria-label={t.ariaLabel}>
      {keys.length > 0 && (
        <div className="hgrp-status-chips">
          {keys.map((key, index) => (
            <StatusChip key={key} index={index} />
          ))}
        </div>
      )}
      {hasUltimate && <UltimateBar />}
    </div>
  );
}

function StatusChip({ index }: { index: number }) {
  const entry = useCombatStatus(useCallback((view: View) => view?.others[index], [index]));
  const t = useMessages().combatStatus;
  if (!entry) return null;
  return (
    <span
      className={`hgrp-status-chip hgrp-glass-panel${entry.paused ? ' paused' : ''}`}
      title={`${t.kinds[entry.kind]}: ${entry.id}`}
    >
      <span className="hgrp-status-chip-label">{labelOf(entry, t)}</span>
      <Clock entry={entry} t={t} />
      <span className="hgrp-status-chip-fill" style={{ width: `${fraction(entry) * 100}%` }} />
    </span>
  );
}

function UltimateBar() {
  const ultimate = useCombatStatus(selectUltimate);
  const t = useMessages().combatStatus;
  if (!ultimate) return null;
  return (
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
  );
}
