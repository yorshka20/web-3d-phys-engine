import { Loader2 } from 'lucide-react';
import { HGRPLoadProgress } from '../../../stages/hgrp/characters';
import type { HGRPControlLoad } from '../../../stages/hgrp/control';
import { useWorkbench, WorkbenchLoad } from '../store';
import { useText } from '../../i18n/locale';
import { type Messages, useMessages } from '../messages';

export function useLoads(): readonly WorkbenchLoad[] {
  return useWorkbench((state) => state.loads);
}

function megabytes(bytes: number): string {
  return (bytes / (1024 * 1024)).toFixed(1);
}

function fraction(progress: HGRPLoadProgress): number | undefined {
  if (progress.phase !== 'download') return undefined;
  return progress.total > 0 ? Math.min(1, progress.loaded / progress.total) : 0;
}

function phaseText(progress: HGRPLoadProgress, t: Messages['load']): string {
  switch (progress.phase) {
    case 'download':
      return t.download(
        megabytes(progress.loaded),
        megabytes(progress.total),
        progress.filesDone,
        progress.files,
      );
    case 'processing':
      return t.processing(megabytes(progress.total));
    case 'setup':
      return t.setup;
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

function controlLoadText(
  { clips, effects, compiling, ready }: HGRPControlLoad,
  t: Messages['load'],
): string {
  if (ready) return t.controlReady;
  if (compiling) return t.controlCompiling(effects.total);
  return t.controlProgress(clips.done, clips.total, effects.done, effects.total);
}

// Entering control mode: every squad member's clips and skill effects load, then the effects'
// pipelines compile. The bar counts what has arrived; once only compiling is left it sweeps.
function ControlLoadToast({ members }: { members: readonly HGRPControlLoad[] }) {
  const t = useMessages().load;
  const tx = useText();
  const total = members.reduce((sum, m) => sum + m.clips.total + m.effects.total, 0);
  const done = members.reduce((sum, m) => sum + m.clips.done + m.effects.done, 0);
  const arriving = total > 0 && done < total;
  const value = arriving ? done / total : undefined;
  return (
    <div className="hgrp-load-toast hgrp-glass-panel">
      <div className="hgrp-load-toast-row">
        <Loader2 size={13} className="hgrp-spin" />
        <span className="hgrp-load-toast-name">{t.enteringControl}</span>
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
      {/* One record per squad slot, in slot order */}
      {members.map((member, slot) => (
        <span key={slot} className="hgrp-mono hgrp-load-toast-detail">
          {tx(member.name)} · {controlLoadText(member, t)}
        </span>
      ))}
    </div>
  );
}

export function LoadToast() {
  const loads = useLoads();
  const control = useWorkbench((state) => state.controlLoad);
  const t = useMessages().load;
  const tx = useText();
  if (loads.length === 0 && !control) return null;
  return (
    <div className="hgrp-load-toast-wrap" role="status" aria-live="polite">
      {control && <ControlLoadToast members={control} />}
      {loads.map(({ assetId, name, progress }) => {
        const value = fraction(progress);
        return (
          <div key={assetId} className="hgrp-load-toast hgrp-glass-panel">
            <div className="hgrp-load-toast-row">
              <Loader2 size={13} className="hgrp-spin" />
              <span className="hgrp-load-toast-name">{t.loading(tx(name))}</span>
              {value !== undefined && (
                <span className="hgrp-mono hgrp-load-toast-pct">{Math.round(value * 100)}%</span>
              )}
            </div>
            <LoadBar progress={progress} />
            <span className="hgrp-mono hgrp-load-toast-detail">{phaseText(progress, t)}</span>
          </div>
        );
      })}
    </div>
  );
}
