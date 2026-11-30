import { Badge, IconButton, Popover, SegmentedControl, Slider, Tooltip } from '@radix-ui/themes';
import { Command } from 'cmdk';
import {
  ChevronDown,
  ChevronUp,
  ChevronsUpDown,
  Film,
  Pause,
  Play,
  Repeat,
  Search,
} from 'lucide-react';
import { ReactNode, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import {
  getPlayheadTime,
  seekPlayback,
  selectSubjectClip,
  setPlaybackLoop,
  setPlaybackPlaying,
  setPlaybackSpeed,
  setTransportOpen,
  subscribePlayhead,
  WorkbenchClip,
  WorkbenchSnapshot,
} from '../store';

const SPEEDS = [0.25, 0.5, 1, 1.5, 2] as const;

function formatClock(seconds: number): string {
  const safe = Math.max(0, seconds);
  const mins = Math.floor(safe / 60);
  return `${mins}:${(safe - mins * 60).toFixed(2).padStart(5, '0')}`;
}

interface TransportBarProps {
  snapshot: WorkbenchSnapshot;
}

export function TransportBar({ snapshot }: TransportBarProps) {
  const [clipMenuOpen, setClipMenuOpen] = useState(false);
  const resumeAfterScrubRef = useRef(false);
  const time = useSyncExternalStore(subscribePlayhead, getPlayheadTime);

  const groupedClips = useMemo(() => {
    const own: WorkbenchClip[] = [];
    const common: WorkbenchClip[] = [];
    const others: WorkbenchClip[] = [];
    for (const clip of snapshot.clips) {
      if (clip.own) {
        own.push(clip);
      } else if (clip.folder.startsWith('_common')) {
        common.push(clip);
      } else {
        others.push(clip);
      }
    }
    return { own, common, others };
  }, [snapshot.clips]);

  if (!snapshot.subjectId) {
    return null;
  }

  const { playback } = snapshot;
  const maxDuration = Math.max(playback.duration, 0.001);
  const tickBackground =
    playback.duration > 0
      ? `repeating-linear-gradient(to right, rgba(255,255,255,0.22) 0 1px, transparent 1px ${100 / playback.duration}%)`
      : 'none';

  const renderClipGroup = (heading: string, items: readonly WorkbenchClip[]) => {
    if (items.length === 0) return null;
    return (
      <Command.Group heading={heading}>
        {items.map((clip) => (
          <Command.Item
            key={clip.name}
            value={clip.name}
            className={`hgrp-cmdk-item${playback.clip === clip.name ? ' active' : ''}`}
            onSelect={() => {
              void selectSubjectClip(clip.name);
              setClipMenuOpen(false);
            }}
          >
            <span className="hgrp-clip-trigger-name">{clip.name}</span>
            <span className="hgrp-cmdk-meta">
              {!clip.drivesBody && (
                <Badge size="1" color="amber" variant="soft">
                  overlay
                </Badge>
              )}
              {clip.duration !== undefined && (
                <span className="hgrp-mono">{clip.duration.toFixed(2)}s</span>
              )}
            </span>
          </Command.Item>
        ))}
      </Command.Group>
    );
  };

  const renderClipPopover = (trigger: ReactNode) => (
    <Popover.Root open={clipMenuOpen} onOpenChange={setClipMenuOpen}>
      <Popover.Trigger>{trigger}</Popover.Trigger>
      <Popover.Content className="hgrp-cmdk-popover" side="top" align="start" sideOffset={8}>
        <Command>
          <div className="hgrp-cmdk-input-wrap">
            <Search size={14} />
            <Command.Input
              className="hgrp-cmdk-input"
              placeholder={`Search ${snapshot.clips.length} clips…`}
            />
          </div>
          <Command.List className="hgrp-cmdk-list">
            <Command.Empty className="hgrp-cmdk-empty">No matching clip</Command.Empty>
            {renderClipGroup(`${snapshot.subjectLabel} clips`, groupedClips.own)}
            {renderClipGroup('Shared body type', groupedClips.common)}
            {renderClipGroup('Other characters', groupedClips.others)}
          </Command.List>
        </Command>
      </Popover.Content>
    </Popover.Root>
  );

  if (!snapshot.layout.transportOpen) {
    return (
      <footer className="hgrp-transport-wrap">
        <div className="hgrp-transport-mini hgrp-glass-panel">
          <Tooltip content={playback.playing ? 'Pause' : 'Play'}>
            <IconButton
              size="1"
              variant="solid"
              color="amber"
              radius="full"
              onClick={() => setPlaybackPlaying(!playback.playing)}
              aria-label={playback.playing ? 'Pause' : 'Play'}
            >
              {playback.playing ? <Pause size={12} /> : <Play size={12} />}
            </IconButton>
          </Tooltip>

          {renderClipPopover(
            <button
              type="button"
              className="hgrp-transport-mini-clip"
              aria-label="Select animation clip"
            >
              <Film size={12} style={{ flexShrink: 0, color: 'var(--hgrp-accent)' }} />
              <span className="hgrp-clip-trigger-name">{playback.clip || 'Bind pose'}</span>
            </button>,
          )}

          <span className="hgrp-mono" style={{ fontSize: 11, color: 'var(--hgrp-text-muted)' }}>
            {formatClock(time)}
          </span>

          <Tooltip content="Expand timeline">
            <IconButton
              size="1"
              variant="ghost"
              color="gray"
              onClick={() => setTransportOpen(true)}
              aria-label="Expand playback timeline"
            >
              <ChevronUp size={13} />
            </IconButton>
          </Tooltip>
        </div>
      </footer>
    );
  }

  return (
    <footer className="hgrp-transport-wrap">
      <div className="hgrp-transport hgrp-glass-panel">
        <div className="hgrp-transport-row">
          {renderClipPopover(
            <button type="button" className="hgrp-clip-trigger" aria-label="Select animation clip">
              <span style={{ display: 'flex', alignItems: 'center', gap: 6, minWidth: 0 }}>
                <Film size={13} style={{ flexShrink: 0, color: 'var(--hgrp-accent)' }} />
                <span className="hgrp-clip-trigger-name">{playback.clip || 'Bind pose'}</span>
              </span>
              <ChevronsUpDown size={13} style={{ flexShrink: 0, opacity: 0.65 }} />
            </button>,
          )}

          <div className="hgrp-transport-controls">
            <Tooltip content={playback.playing ? 'Pause' : 'Play'}>
              <IconButton
                size="1"
                variant="solid"
                color="amber"
                onClick={() => setPlaybackPlaying(!playback.playing)}
                aria-label={playback.playing ? 'Pause' : 'Play'}
              >
                {playback.playing ? <Pause size={13} /> : <Play size={13} />}
              </IconButton>
            </Tooltip>

            <Tooltip content={playback.loop ? 'Loop enabled' : 'Loop disabled'}>
              <IconButton
                size="1"
                variant={playback.loop ? 'soft' : 'ghost'}
                color={playback.loop ? 'amber' : 'gray'}
                onClick={() => setPlaybackLoop(!playback.loop)}
                aria-label="Toggle loop"
              >
                <Repeat size={13} />
              </IconButton>
            </Tooltip>

            <SegmentedControl.Root
              size="1"
              value={String(playback.speed)}
              onValueChange={(value) => setPlaybackSpeed(Number(value))}
            >
              {SPEEDS.map((speed) => (
                <SegmentedControl.Item key={speed} value={String(speed)}>
                  {speed}×
                </SegmentedControl.Item>
              ))}
            </SegmentedControl.Root>

            <Tooltip content="Collapse timeline">
              <IconButton
                size="1"
                variant="ghost"
                color="gray"
                onClick={() => setTransportOpen(false)}
                aria-label="Collapse playback timeline"
              >
                <ChevronDown size={14} />
              </IconButton>
            </Tooltip>
          </div>
        </div>

        <div className="hgrp-timeline-row">
          <div
            className="hgrp-timeline-slider-wrap"
            onPointerDown={() => {
              resumeAfterScrubRef.current = playback.playing;
              if (playback.playing) setPlaybackPlaying(false);
            }}
            onPointerUp={() => {
              if (resumeAfterScrubRef.current) setPlaybackPlaying(true);
              resumeAfterScrubRef.current = false;
            }}
            onPointerCancel={() => {
              if (resumeAfterScrubRef.current) setPlaybackPlaying(true);
              resumeAfterScrubRef.current = false;
            }}
          >
            <Slider
              size="1"
              min={0}
              max={maxDuration}
              step={0.001}
              value={[Math.min(time, maxDuration)]}
              onValueChange={([next]) => seekPlayback(next)}
              aria-label="Clip timeline"
            />
            <div className="hgrp-timeline-ticks" style={{ background: tickBackground }} />
          </div>
          <span className="hgrp-time-readout hgrp-mono">
            {formatClock(time)} / {formatClock(playback.duration)}
          </span>
        </div>
      </div>
    </footer>
  );
}
