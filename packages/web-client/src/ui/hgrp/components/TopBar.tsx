import { ToggleIconButton } from './ToggleIconButton';
import { Badge, IconButton, Select, Tooltip } from '@radix-ui/themes';
import {
  Camera,
  ChevronDown,
  ChevronUp,
  Compass,
  EyeOff,
  Info,
  Focus,
  Lock,
  LockOpen,
  Minimize2,
  RotateCcw,
  ScanFace,
  Sun,
} from 'lucide-react';
import { useState } from 'react';
import {
  applyCameraView,
  captureScreenshot,
  collapseAllPanels,
  faceCameraSubject,
  frameCameraSubject,
  setAboutOpen,
  setCameraLocked,
  hideWorkbenchUI,
  resetCameraView,
  selectLookPreset,
  setTopBarOpen,
  useWorkbench,
} from '../store';
import { CAMERA_VIEW_PRESETS } from '../../camera/views';

export function TopBar() {
  const [viewKey, setViewKey] = useState<string>('');
  const open = useWorkbench((state) => state.layout.topBarOpen);
  const subjectName = useWorkbench((state) => state.subjectName);
  const hasSubject = useWorkbench((state) => state.subjectLabel !== '');
  const looks = useWorkbench((state) => state.looks);
  const activeLookId = useWorkbench((state) => state.activeLookId);
  const cameraLocked = useWorkbench((state) => state.cameraLocked);

  if (!open) {
    return (
      <div className="hgrp-topbar-wrap">
        <Tooltip content="Expand toolbar">
          <button
            type="button"
            className="hgrp-topbar-collapsed hgrp-glass-panel"
            onClick={() => setTopBarOpen(true)}
            aria-label="Expand toolbar"
          >
            <span className="hgrp-brand-dot" />
            <span className="hgrp-brand">{subjectName || 'HGRP'}</span>
            <ChevronDown size={13} style={{ opacity: 0.7 }} />
          </button>
        </Tooltip>
      </div>
    );
  }

  return (
    <header className="hgrp-topbar-wrap">
      <div className="hgrp-topbar hgrp-glass-panel">
        <div className="hgrp-topbar-group">
          <span className="hgrp-brand-dot" />
          <Badge size="1" color={hasSubject ? 'amber' : 'gray'} variant="soft">
            {subjectName || 'Stage'}
          </Badge>
        </div>

        <span className="hgrp-divider-v" />

        <div className="hgrp-topbar-group">
          <Tooltip content="Look preset">
            <span className="hgrp-select-prefix">
              <Sun size={13} />
            </span>
          </Tooltip>
          <Select.Root size="1" value={activeLookId} onValueChange={selectLookPreset}>
            <Select.Trigger variant="ghost" />
            <Select.Content position="popper">
              {looks.map((look) => (
                <Select.Item key={look.id} value={look.id}>
                  {look.builtin ? look.label : `${look.label} (saved)`}
                </Select.Item>
              ))}
            </Select.Content>
          </Select.Root>
        </div>

        <div className="hgrp-topbar-group">
          <Tooltip content="Camera angle preset">
            <span className="hgrp-select-prefix">
              <Compass size={13} />
            </span>
          </Tooltip>
          <Select.Root
            size="1"
            value={viewKey}
            onValueChange={(value) => {
              applyCameraView(value);
              setViewKey('');
            }}
          >
            <Select.Trigger variant="ghost" placeholder="View…" />
            <Select.Content position="popper">
              {CAMERA_VIEW_PRESETS.map((view) => (
                <Select.Item key={view.id} value={view.id}>
                  {view.key ? `${view.label} (${view.key})` : view.label}
                </Select.Item>
              ))}
            </Select.Content>
          </Select.Root>
        </div>

        <span className="hgrp-divider-v" />

        <div className="hgrp-topbar-group">
          <Tooltip content="Frame subject (F)">
            <IconButton
              size="1"
              variant="ghost"
              color="gray"
              onClick={frameCameraSubject}
              aria-label="Frame subject"
            >
              <Focus size={14} />
            </IconButton>
          </Tooltip>
          <Tooltip content="Face close-up (G)">
            <IconButton
              size="1"
              variant="ghost"
              color="gray"
              onClick={faceCameraSubject}
              aria-label="Face close-up"
            >
              <ScanFace size={14} />
            </IconButton>
          </Tooltip>
          <Tooltip
            content={
              cameraLocked
                ? 'Camera locked on the framed character (L)'
                : 'Lock the camera on the framed character (L)'
            }
          >
            <ToggleIconButton
              size="1"
              pressed={cameraLocked}
              onClick={() => setCameraLocked(!cameraLocked)}
              aria-label="Camera lock"
            >
              {cameraLocked ? <Lock size={14} /> : <LockOpen size={14} />}
            </ToggleIconButton>
          </Tooltip>
          <Tooltip content="Reset camera (Home)">
            <IconButton
              size="1"
              variant="ghost"
              color="gray"
              onClick={resetCameraView}
              aria-label="Reset camera"
            >
              <RotateCcw size={14} />
            </IconButton>
          </Tooltip>
          <Tooltip content="Save PNG screenshot">
            <IconButton
              size="1"
              variant="ghost"
              color="gray"
              onClick={captureScreenshot}
              aria-label="Save screenshot"
            >
              <Camera size={14} />
            </IconButton>
          </Tooltip>
        </div>

        <span className="hgrp-divider-v" />

        <div className="hgrp-topbar-group">
          <Tooltip content="About, disclaimer and credits">
            <IconButton
              size="1"
              variant="ghost"
              color="gray"
              onClick={() => setAboutOpen(true)}
              aria-label="About"
            >
              <Info size={14} />
            </IconButton>
          </Tooltip>
          <Tooltip content="Collapse all panels">
            <IconButton
              size="1"
              variant="ghost"
              color="gray"
              onClick={collapseAllPanels}
              aria-label="Collapse all panels"
            >
              <Minimize2 size={14} />
            </IconButton>
          </Tooltip>
          <Tooltip content="Hide all UI (H)">
            <IconButton
              size="1"
              variant="ghost"
              color="gray"
              onClick={hideWorkbenchUI}
              aria-label="Hide all UI"
            >
              <EyeOff size={14} />
            </IconButton>
          </Tooltip>
          <Tooltip content="Collapse toolbar">
            <IconButton
              size="1"
              variant="ghost"
              color="gray"
              onClick={() => setTopBarOpen(false)}
              aria-label="Collapse toolbar"
            >
              <ChevronUp size={14} />
            </IconButton>
          </Tooltip>
        </div>
      </div>
    </header>
  );
}
