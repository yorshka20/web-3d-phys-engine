import { Loader2 } from 'lucide-react';
import { useSyncExternalStore } from 'react';
import { HGRPLoadProgress } from '../../../stages/hgrp/characters';
import { getLoads, subscribeLoads, WorkbenchLoad } from '../store';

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
      return 'Rigging & first clip';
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

export function LoadToast() {
  const loads = useLoads();
  if (loads.length === 0) return null;
  return (
    <div className="hgrp-load-toast-wrap" role="status" aria-live="polite">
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
