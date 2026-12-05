import { Loader2 } from 'lucide-react';
import { useSyncExternalStore } from 'react';
import { HGRPLoadProgress } from '../../../stages/hgrp/characters';
import type { HGRPControlLoad } from '../../../stages/hgrp/control';
import {
  getControlLoad,
  getLoads,
  subscribeControlLoad,
  subscribeLoads,
  WorkbenchLoad,
} from '../store';

export function useLoads(): readonly WorkbenchLoad[] {
  return useSyncExternalStore(subscribeLoads, getLoads);
}

function megabytes(bytes: number): string {
  return (bytes / (1024 * 1024)).toFixed(1);
}

function fraction(progress: HGRPLoadProgress): number | undefined {
  if (progress.phase !== 'download') return undefined;
  return progress.total > 0 ? Math.min(1, progress.loaded / progress.total) : 0;
}

function phaseText(progress: HGRPLoadProgress): string {
  switch (progress.phase) {
    case 'download':
      return `${megabytes(progress.loaded)} / ${megabytes(progress.total)} MB · ${progress.filesDone}/${progress.files} files`;
    case 'processing':
      return `Building materials · ${megabytes(progress.total)} MB`;
    case 'setup':
      return 'Rigging & entrance';
  }
}

// Determinate while bytes are counted; once everything is in, the remaining steps have no
// measurable size and the bar sweeps instead
export function LoadBar({ progress }: { progress: HGRPLoadProgress }) {
  const value = fraction(progress);
  return (
    <div className={`hgrp-load-bar${value === undefined ? ' indeterminate' : ''}`}>
      <div
        className="hgrp-load-bar-fill"
        style={value === undefined ? undefined : { width: `${value * 100}%` }}
      />
    </div>
  );
}

function controlLoadText({ clips, effects, compiling, ready }: HGRPControlLoad): string {
  if (ready) return 'ready';
  if (compiling) return `compiling ${effects.total} effects`;
  return `clips ${clips.done}/${clips.total} · effects ${effects.done}/${effects.total}`;
}

// Entering control mode: every squad member's clips and skill effects load, then the effects'
// pipelines compile. The bar counts what has arrived; once only compiling is left it sweeps.
function ControlLoadToast({ members }: { members: readonly HGRPControlLoad[] }) {
  const total = members.reduce((sum, m) => sum + m.clips.total + m.effects.total, 0);
  const done = members.reduce((sum, m) => sum + m.clips.done + m.effects.done, 0);
  const arriving = total > 0 && done < total;
  const value = arriving ? done / total : undefined;
  return (
    <div className="hgrp-load-toast hgrp-glass-panel">
      <div className="hgrp-load-toast-row">
        <Loader2 size={13} className="hgrp-spin" />
        <span className="hgrp-load-toast-name">Entering control mode</span>
        {value !== undefined && (
          <span className="hgrp-mono hgrp-load-toast-pct">{Math.round(value * 100)}%</span>
        )}
      </div>
      <div className={`hgrp-load-bar${value === undefined ? ' indeterminate' : ''}`}>
        <div
          className="hgrp-load-bar-fill"
          style={value === undefined ? undefined : { width: `${value * 100}%` }}
        />
      </div>
      {members.map((member) => (
        <span key={member.label} className="hgrp-mono hgrp-load-toast-detail">
          {member.label} · {controlLoadText(member)}
        </span>
      ))}
    </div>
  );
}

export function LoadToast() {
  const loads = useLoads();
  const control = useSyncExternalStore(subscribeControlLoad, getControlLoad);
  if (loads.length === 0 && !control) return null;
  return (
    <div className="hgrp-load-toast-wrap" role="status" aria-live="polite">
      {control && <ControlLoadToast members={control} />}
      {loads.map(({ assetId, label, progress }) => {
        const value = fraction(progress);
        return (
          <div key={assetId} className="hgrp-load-toast hgrp-glass-panel">
            <div className="hgrp-load-toast-row">
              <Loader2 size={13} className="hgrp-spin" />
              <span className="hgrp-load-toast-name">Loading {label}</span>
              {value !== undefined && (
                <span className="hgrp-mono hgrp-load-toast-pct">{Math.round(value * 100)}%</span>
              )}
            </div>
            <LoadBar progress={progress} />
            <span className="hgrp-mono hgrp-load-toast-detail">{phaseText(progress)}</span>
          </div>
        );
      })}
    </div>
  );
}
