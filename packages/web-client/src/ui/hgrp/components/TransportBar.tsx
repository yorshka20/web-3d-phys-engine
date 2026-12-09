import { ToggleIconButton } from './ToggleIconButton';
import { IconButton, Popover, SegmentedControl, Select, Slider, Tooltip } from '@radix-ui/themes';
import { ChevronDown, ChevronUp, ChevronsUpDown, Film, Pause, Play, Repeat } from 'lucide-react';
import { ReactNode, useRef, useState } from 'react';
import { ClipBrowser } from './ClipBrowser';
import { EmotionPicker } from './EmotionPicker';
import {
  seekPlayback,
  selectClipState,
  selectSubjectClip,
  setPlaybackLoop,
  setPlaybackPlaying,
  setPlaybackSpeed,
  setTransportOpen,
} from '../store';
import { useMessages } from './messages';
import { usePlayheadTime, useText, useWorkbench } from './hooks';

const SPEEDS = [0.25, 0.5, 1, 1.5, 2] as const;

// 'Base Layer.Weapon.FromEquip' -> 'Weapon.FromEquip': the layer is the same for every state
function stateLabel(state: string): string {
  const dot = state.indexOf('.');
  return dot >= 0 ? state.slice(dot + 1) : state;
}

function formatClock(seconds: number): string {
  const safe = Math.max(0, seconds);
  const mins = Math.floor(safe / 60);
  return `${mins}:${(safe - mins * 60).toFixed(2).padStart(5, '0')}`;
}

// The playhead moves every playing frame; only these leaves read it, so the rest of the bar
// re-renders when the playback itself changes
function PlayheadClock() {
  return <>{formatClock(usePlayheadTime())}</>;
}

const seekTo = ([time]: number[]) => seekPlayback(time);

function PlayheadSlider({ duration, label }: { duration: number; label: string }) {
  const time = usePlayheadTime();
  return (
    <Slider
      size="1"
      min={0}
      max={duration}
      step={0.001}
      value={[Math.min(time, duration)]}
      onValueChange={seekTo}
      aria-label={label}
    />
  );
}

export function TransportBar() {
  const [clipMenuOpen, setClipMenuOpen] = useState(false);
  const resumeAfterScrubRef = useRef(false);
  const subjectId = useWorkbench((state) => state.subjectId);
  const subjectName = useWorkbench((state) => state.subjectName);
  const clips = useWorkbench((state) => state.clips);
  const playback = useWorkbench((state) => state.playback);
  const open = useWorkbench((state) => state.layout.transportOpen);
  const m = useMessages();
  const t = m.transport;
  const tx = useText();

  if (!subjectId) {
    return null;
  }

  const maxDuration = Math.max(playback.duration, 0.001);
  const tickBackground =
    playback.duration > 0
      ? `repeating-linear-gradient(to right, rgba(255,255,255,0.22) 0 1px, transparent 1px ${100 / playback.duration}%)`
      : 'none';

  const renderClipPopover = (trigger: ReactNode) => (
    <Popover.Root open={clipMenuOpen} onOpenChange={setClipMenuOpen}>
      <Popover.Trigger>{trigger}</Popover.Trigger>
      <Popover.Content
        className="hgrp-cmdk-popover hgrp-clip-browser-popover"
        side="top"
        align="start"
        sideOffset={8}
      >
        <ClipBrowser
          clips={clips}
          subjectName={subjectName ? tx(subjectName) : ''}
          currentClip={playback.clip}
          onSelect={(name) => {
            void selectSubjectClip(name);
            setClipMenuOpen(false);
          }}
        />
      </Popover.Content>
    </Popover.Root>
  );

  if (!open) {
    return (
      <footer className="hgrp-transport-wrap">
        <div className="hgrp-transport-mini hgrp-glass-panel">
          <Tooltip content={playback.playing ? m.common.pause : m.common.play}>
            <IconButton
              size="1"
              variant="solid"
              color="amber"
              radius="full"
              onClick={() => setPlaybackPlaying(!playback.playing)}
              aria-label={playback.playing ? m.common.pause : m.common.play}
            >
              {playback.playing ? <Pause size={12} /> : <Play size={12} />}
            </IconButton>
          </Tooltip>

          {renderClipPopover(
            <button type="button" className="hgrp-transport-mini-clip" aria-label={t.selectClip}>
              <Film size={12} style={{ flexShrink: 0, color: 'var(--hgrp-accent)' }} />
              <span className="hgrp-clip-trigger-name">{playback.clip || t.bindPose}</span>
            </button>,
          )}

          <span className="hgrp-mono" style={{ fontSize: 11, color: 'var(--hgrp-text-muted)' }}>
            <PlayheadClock />
          </span>

          <Tooltip content={t.expand}>
            <IconButton
              size="1"
              variant="ghost"
              color="gray"
              onClick={() => setTransportOpen(true)}
              aria-label={t.expandLabel}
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
            <button type="button" className="hgrp-clip-trigger" aria-label={t.selectClip}>
              <span style={{ display: 'flex', alignItems: 'center', gap: 6, minWidth: 0 }}>
                <Film size={13} style={{ flexShrink: 0, color: 'var(--hgrp-accent)' }} />
                <span className="hgrp-clip-trigger-name">{playback.clip || t.bindPose}</span>
              </span>
              <ChevronsUpDown size={13} style={{ flexShrink: 0, opacity: 0.65 }} />
            </button>,
          )}

          {playback.states.length > 1 && (
            <Select.Root
              size="1"
              value={String(playback.state)}
              onValueChange={(value) => selectClipState(Number(value))}
            >
              <Select.Trigger
                variant="ghost"
                className="hgrp-clip-state"
                title={t.stateHint}
                aria-label={t.stateLabel}
              />
              <Select.Content position="popper">
                {playback.states.map((state, index) => (
                  <Select.Item key={state} value={String(index)}>
                    {stateLabel(state)}
                  </Select.Item>
                ))}
              </Select.Content>
            </Select.Root>
          )}

          <EmotionPicker subjectId={subjectId} />

          <div className="hgrp-transport-controls">
            <Tooltip content={playback.playing ? m.common.pause : m.common.play}>
              <IconButton
                size="1"
                variant="solid"
                color="amber"
                onClick={() => setPlaybackPlaying(!playback.playing)}
                aria-label={playback.playing ? m.common.pause : m.common.play}
              >
                {playback.playing ? <Pause size={13} /> : <Play size={13} />}
              </IconButton>
            </Tooltip>

            <Tooltip content={playback.loop ? t.loopOn : t.loopOff}>
              <ToggleIconButton
                size="1"
                pressed={playback.loop}
                color="amber"
                onClick={() => setPlaybackLoop(!playback.loop)}
                aria-label={t.loopLabel}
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

            <Tooltip content={t.collapse}>
              <IconButton
                size="1"
                variant="ghost"
                color="gray"
                className="hgrp-transport-collapse"
                onClick={() => setTransportOpen(false)}
                aria-label={t.collapseLabel}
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
            <PlayheadSlider duration={maxDuration} label={t.timeline} />
            <div className="hgrp-timeline-ticks" style={{ background: tickBackground }} />
          </div>
          <span className="hgrp-time-readout hgrp-mono">
            <PlayheadClock /> / {formatClock(playback.duration)}
          </span>
        </div>
      </div>
    </footer>
  );
}
