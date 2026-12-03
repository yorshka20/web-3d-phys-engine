import { ToggleIconButton } from './ToggleIconButton';
import { IconButton, Popover, SegmentedControl, Slider, Tooltip } from '@radix-ui/themes';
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

// The pool holds every character's clips (thousands) and cmdk mounts every item it is given, so
// the picker hands it only what can be read: the subject's own clips, the other folders folded
// into one row each until a search opens them, and at most this many search matches beyond the
// subject's own.
const MATCH_LIMIT = 150;

interface ClipEntry {
  clip: WorkbenchClip;
  key: string; // lowercased name, the search haystack
}

interface ClipFolder {
  folder: string;
  entries: ClipEntry[];
}

function foldersOf(entries: readonly ClipEntry[]): ClipFolder[] {
  const byFolder = new Map<string, ClipEntry[]>();
  for (const entry of entries) {
    const list = byFolder.get(entry.clip.folder);
    if (list) list.push(entry);
    else byFolder.set(entry.clip.folder, [entry]);
  }
  return [...byFolder].map(([folder, list]) => ({ folder, entries: list }));
}

// Every whitespace-separated term must appear in the name
function matches(entry: ClipEntry, terms: readonly string[]): boolean {
  return terms.every((term) => entry.key.includes(term));
}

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
  const [query, setQuery] = useState('');
  const resumeAfterScrubRef = useRef(false);
  const time = useSyncExternalStore(subscribePlayhead, getPlayheadTime);

  const groupedClips = useMemo(() => {
    const own: ClipEntry[] = [];
    const common: ClipEntry[] = [];
    const others: ClipEntry[] = [];
    for (const clip of snapshot.clips) {
      const entry = { clip, key: clip.name.toLowerCase() };
      if (clip.own) {
        own.push(entry);
      } else if (clip.folder.startsWith('_common')) {
        common.push(entry);
      } else {
        others.push(entry);
      }
    }
    return { own, common: foldersOf(common), others: foldersOf(others) };
  }, [snapshot.clips]);

  const visible = useMemo(() => {
    const terms = query.toLowerCase().split(/\s+/).filter(Boolean);
    if (terms.length === 0) {
      return { own: groupedClips.own, matches: [] as ClipEntry[], hidden: 0, folded: true };
    }
    const own = groupedClips.own.filter((entry) => matches(entry, terms));
    const rest = [...groupedClips.common, ...groupedClips.others].flatMap((folder) =>
      folder.entries.filter((entry) => matches(entry, terms)),
    );
    return {
      own,
      matches: rest.slice(0, MATCH_LIMIT),
      hidden: Math.max(0, rest.length - MATCH_LIMIT),
      folded: false,
    };
  }, [groupedClips, query]);

  if (!snapshot.subjectId) {
    return null;
  }

  const { playback } = snapshot;
  const maxDuration = Math.max(playback.duration, 0.001);
  const tickBackground =
    playback.duration > 0
      ? `repeating-linear-gradient(to right, rgba(255,255,255,0.22) 0 1px, transparent 1px ${100 / playback.duration}%)`
      : 'none';

  const renderClipGroup = (heading: string, items: readonly ClipEntry[]) => {
    if (items.length === 0) return null;
    return (
      <Command.Group heading={heading}>
        {items.map(({ clip }) => (
          <Command.Item
            key={clip.name}
            value={clip.name}
            className={`hgrp-cmdk-item${playback.clip === clip.name ? ' active' : ''}`}
            onSelect={() => {
              void selectSubjectClip(clip.name);
              setClipMenuOpen(false);
              setQuery('');
            }}
          >
            <span className="hgrp-clip-trigger-name">{clip.name}</span>
            <span className="hgrp-cmdk-meta">
              {!clip.drivesBody && <span className="hgrp-cmdk-badge">overlay</span>}
              {clip.bodyStill ? (
                <span
                  className="hgrp-cmdk-badge warn"
                  title="Humanoid clip, but this character has no Avatar: only the secondary bones move"
                >
                  no avatar
                </span>
              ) : (
                clip.humanoid && <span className="hgrp-cmdk-badge muted">humanoid</span>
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

  // A folded folder: one row that opens its clips by searching for the folder
  const renderFolderGroup = (heading: string, folders: readonly ClipFolder[]) => {
    if (folders.length === 0) return null;
    return (
      <Command.Group heading={heading}>
        {folders.map(({ folder, entries }) => (
          <Command.Item
            key={folder}
            value={`folder:${folder}`}
            className="hgrp-cmdk-item"
            onSelect={() => setQuery(folder)}
          >
            <span className="hgrp-clip-trigger-name">{folder}</span>
            <span className="hgrp-cmdk-meta">
              <span className="hgrp-mono">{entries.length}</span>
            </span>
          </Command.Item>
        ))}
      </Command.Group>
    );
  };

  const renderClipPopover = (trigger: ReactNode) => (
    <Popover.Root
      open={clipMenuOpen}
      onOpenChange={(open) => {
        setClipMenuOpen(open);
        if (!open) setQuery('');
      }}
    >
      <Popover.Trigger>{trigger}</Popover.Trigger>
      <Popover.Content className="hgrp-cmdk-popover" side="top" align="start" sideOffset={8}>
        <Command shouldFilter={false}>
          <div className="hgrp-cmdk-input-wrap">
            <Search size={14} />
            <Command.Input
              value={query}
              onValueChange={setQuery}
              className="hgrp-cmdk-input"
              placeholder={`Search ${snapshot.clips.length} clips…`}
            />
          </div>
          <Command.List className="hgrp-cmdk-list">
            <Command.Empty className="hgrp-cmdk-empty">No matching clip</Command.Empty>
            {renderClipGroup(`${snapshot.subjectLabel} clips`, visible.own)}
            {visible.folded ? (
              <>
                {renderFolderGroup('Shared body type', groupedClips.common)}
                {renderFolderGroup('Other characters', groupedClips.others)}
              </>
            ) : (
              renderClipGroup('Shared body type and other characters', visible.matches)
            )}
            {visible.hidden > 0 && (
              <div className="hgrp-cmdk-empty">
                {visible.hidden} more matches — refine the search
              </div>
            )}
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
              <ToggleIconButton
                size="1"
                pressed={playback.loop}
                color="amber"
                onClick={() => setPlaybackLoop(!playback.loop)}
                aria-label="Toggle loop"
              >
                <Repeat size={13} />
              </ToggleIconButton>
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
                className="hgrp-transport-collapse"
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
