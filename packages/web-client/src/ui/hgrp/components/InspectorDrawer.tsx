import { Button, IconButton, Tabs, Tooltip } from '@radix-ui/themes';
import { HelpCircle, Sliders, X } from 'lucide-react';
import { InspectorTabId, setInspectorOpen, setInspectorTab, useWorkbench } from '../store';
import { CameraTab } from './CameraTab';
import { CharacterTab } from './CharacterTab';
import { SceneTab } from './SceneTab';
import { StageTab } from './StageTab';
import { useMessages } from '../messages';

interface InspectorDrawerProps {
  onOpenShortcuts: () => void;
}

export function InspectorDrawer({ onOpenShortcuts }: InspectorDrawerProps) {
  const open = useWorkbench((state) => state.layout.inspectorOpen);
  const activeTab = useWorkbench((state) => state.layout.inspectorTab);
  const t = useMessages().inspector;
  if (!open) {
    return (
      <div className="hgrp-inspector-corner">
        <div className="hgrp-corner-pill hgrp-glass-panel">
          <Tooltip content={t.open}>
            <Button size="1" variant="ghost" color="gray" onClick={() => setInspectorOpen(true)}>
              <Sliders size={13} />
              <span>{t.title}</span>
            </Button>
          </Tooltip>
          <span className="hgrp-divider-v" />
          <Tooltip content={t.shortcuts}>
            <IconButton
              size="1"
              variant="ghost"
              color="gray"
              onClick={onOpenShortcuts}
              aria-label={t.shortcutsLabel}
            >
              <HelpCircle size={13} />
            </IconButton>
          </Tooltip>
        </div>
      </div>
    );
  }

  return (
    <aside className="hgrp-inspector hgrp-glass-panel" aria-label={t.ariaLabel}>
      <div className="hgrp-panel-header">
        <span className="hgrp-panel-title">
          <Sliders size={14} />
          <span>{t.title}</span>
        </span>
        <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
          <Tooltip content={t.shortcuts}>
            <IconButton
              size="1"
              variant="ghost"
              color="gray"
              onClick={onOpenShortcuts}
              aria-label={t.shortcutsLabel}
            >
              <HelpCircle size={13} />
            </IconButton>
          </Tooltip>
          <IconButton
            size="1"
            variant="ghost"
            color="gray"
            onClick={() => setInspectorOpen(false)}
            aria-label={t.close}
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
          <Tabs.Trigger value="stage">{t.tabs.stage}</Tabs.Trigger>
          <Tabs.Trigger value="character">{t.tabs.character}</Tabs.Trigger>
          <Tabs.Trigger value="camera">{t.tabs.camera}</Tabs.Trigger>
          <Tabs.Trigger value="scene">{t.tabs.scene}</Tabs.Trigger>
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
