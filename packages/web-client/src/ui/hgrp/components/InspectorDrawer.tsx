import { Button, IconButton, Tabs, Tooltip } from '@radix-ui/themes';
import { HelpCircle, Sliders, X } from 'lucide-react';
import { InspectorTabId, setInspectorOpen, setInspectorTab, useWorkbench } from '../store';
import { CameraTab } from './CameraTab';
import { CharacterTab } from './CharacterTab';
import { SceneTab } from './SceneTab';
import { StageTab } from './StageTab';

interface InspectorDrawerProps {
  onOpenShortcuts: () => void;
}

export function InspectorDrawer({ onOpenShortcuts }: InspectorDrawerProps) {
  const open = useWorkbench((state) => state.layout.inspectorOpen);
  const activeTab = useWorkbench((state) => state.layout.inspectorTab);
  if (!open) {
    return (
      <div className="hgrp-inspector-corner">
        <div className="hgrp-corner-pill hgrp-glass-panel">
          <Tooltip content="Open inspector panel (P)">
            <Button size="1" variant="ghost" color="gray" onClick={() => setInspectorOpen(true)}>
              <Sliders size={13} />
              <span>Inspector</span>
            </Button>
          </Tooltip>
          <span className="hgrp-divider-v" />
          <Tooltip content="Keyboard shortcuts (?)">
            <IconButton
              size="1"
              variant="ghost"
              color="gray"
              onClick={onOpenShortcuts}
              aria-label="Keyboard shortcuts"
            >
              <HelpCircle size={13} />
            </IconButton>
          </Tooltip>
        </div>
      </div>
    );
  }

  return (
    <aside className="hgrp-inspector hgrp-glass-panel" aria-label="HGRP Inspector">
      <div className="hgrp-panel-header">
        <span className="hgrp-panel-title">
          <Sliders size={14} />
          <span>Inspector</span>
        </span>
        <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
          <Tooltip content="Keyboard shortcuts (?)">
            <IconButton
              size="1"
              variant="ghost"
              color="gray"
              onClick={onOpenShortcuts}
              aria-label="Keyboard shortcuts"
            >
              <HelpCircle size={13} />
            </IconButton>
          </Tooltip>
          <IconButton
            size="1"
            variant="ghost"
            color="gray"
            onClick={() => setInspectorOpen(false)}
            aria-label="Close inspector"
          >
            <X size={14} />
          </IconButton>
        </div>
      </div>

      <Tabs.Root
        className="hgrp-inspector-tabs"
        value={activeTab}
        onValueChange={(value) => setInspectorTab(value as InspectorTabId)}
      >
        <Tabs.List size="1" className="hgrp-inspector-tablist">
          <Tabs.Trigger value="stage">Stage</Tabs.Trigger>
          <Tabs.Trigger value="character">Character</Tabs.Trigger>
          <Tabs.Trigger value="camera">Camera</Tabs.Trigger>
          <Tabs.Trigger value="scene">Scene</Tabs.Trigger>
        </Tabs.List>

        <div className="hgrp-inspector-scroll">
          {activeTab === 'stage' && <StageTab />}
          {activeTab === 'character' && <CharacterTab />}
          {activeTab === 'camera' && <CameraTab />}
          {activeTab === 'scene' && <SceneTab />}
        </div>
      </Tabs.Root>
    </aside>
  );
}
