import {
  type CombatStateKind,
  CombatStatesComponent,
} from '@ecs/components/combat/CombatStatesComponent';
import { type SkillKey, SkillSlotsComponent } from '@ecs/components/combat/SkillSlotsComponent';
import { hgrpControlled, onHGRPControlChange } from '../../stages/hgrp/control';
import { frameSampleStore } from './frameSample';

/** A combat state of the controlled character with a clock, as the status bar shows it. */
export interface CombatStatusEntry {
  kind: Exclude<CombatStateKind, 'cast'>;
  id: string;
  // The skill a key state puts on its key
  skill?: string;
  // Seconds left of `duration`; Infinity for a state on until something ends it
  remaining: number;
  duration: number;
  paused: boolean;
}

export interface CombatStatusView {
  // What the ultimate left on: the first state its cast led to (a mode before a key change)
  ultimate: CombatStatusEntry | undefined;
  others: CombatStatusEntry[];
}

function read(): CombatStatusView | undefined {
  const entity = hgrpControlled()?.character.entity;
  const states = entity?.tryGetComponent(CombatStatesComponent);
  if (!states) return undefined;
  const slots = entity!.tryGetComponent(SkillSlotsComponent);
  const ultimateSkill = slots?.base.ultimate;
  const entries = states.states.flatMap((state): (CombatStatusEntry & { cause?: string })[] =>
    state.kind === 'cast'
      ? []
      : [
          {
            kind: state.kind,
            id: state.id,
            ...(state.kind === 'key' ? { skill: slots?.skillFor(state.id as SkillKey) } : {}),
            remaining: state.remaining,
            duration: state.duration,
            paused: state.paused > 0,
            cause: state.cause,
          },
        ],
  );
  const byUltimate = (kind: CombatStatusEntry['kind']) =>
    entries.find(
      (entry) => entry.kind === kind && entry.cause === ultimateSkill && entry.duration < Infinity,
    );
  const ultimate =
    ultimateSkill === undefined ? undefined : (byUltimate('mode') ?? byUltimate('key'));
  return {
    ultimate,
    others: entries.filter((entry) => entry !== ultimate),
  };
}

// Every frame: the bars run down smoothly
export const combatStatus = frameSampleStore(read, { wakeOn: onHGRPControlChange });
