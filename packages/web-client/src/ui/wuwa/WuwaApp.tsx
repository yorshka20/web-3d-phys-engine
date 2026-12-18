import { Transform3DComponent } from '@ecs/components/physics/Transform3DComponent';
import { ActiveCameraTag } from '@ecs/components/rendering/camera/ActiveCameraTag';
import { Camera3DComponent } from '@ecs/components/rendering/camera/Camera3DComponent';
import { CameraControlComponent } from '@ecs/components/rendering/camera/CameraControlComponent';
import type { World } from '@ecs/core/ecs/World';
import { Badge, Button, IconButton, Tabs, TextField, Theme, Tooltip } from '@radix-ui/themes';
import { ChevronLeft, Loader2, Search, Sliders, Users, X } from 'lucide-react';
import { useState } from 'react';
import { useStore } from 'zustand';
import { createStore } from 'zustand/vanilla';
import { type WuwaControls, wuwaStage } from '../../stages/wuwa';
import { OrbitFields } from '../camera/OrbitFields';
import { ViewFields } from '../camera/ViewFields';
import { cameraViews } from '../camera/views';
import { LazyAccordion } from '../hgrp/components/ControlFields';
import { ShortcutsButton } from '../hgrp/components/ShortcutsButton';
import { ShortcutsDialog } from '../hgrp/components/ShortcutsDialog';
import { EntityInspector } from '../inspector/EntityInspector';
import { useFrameTick } from '../useFrameTick';

type InspectorTab = 'camera' | 'scene';

interface WuwaLayout {
  rosterOpen: boolean;
  inspectorOpen: boolean;
  inspectorTab: InspectorTab;
  shortcutsOpen: boolean;
}

export const wuwaLayout = createStore<WuwaLayout>()(() => ({
  rosterOpen: true,
  inspectorOpen: false,
  inspectorTab: 'camera',
  shortcutsOpen: false,
}));

export function WuwaApp({ controls }: { controls: WuwaControls }) {
  const shortcutsOpen = useStore(wuwaLayout, (s) => s.shortcutsOpen);
  return (
    <Theme appearance="dark" accentColor="amber" grayColor="slate" radius="medium" scaling="90%">
      <div className="hgrp-workbench">
        <Roster controls={controls} />
        <Inspector world={controls.world} />
        <ShortcutsButton onOpen={() => wuwaLayout.setState({ shortcutsOpen: true })} />
        <ShortcutsDialog
          open={shortcutsOpen}
          onOpenChange={(open) => wuwaLayout.setState({ shortcutsOpen: open })}
        />
      </div>
    </Theme>
  );
}

function Roster({ controls }: { controls: WuwaControls }) {
  const [query, setQuery] = useState('');
  const open = useStore(wuwaLayout, (s) => s.rosterOpen);
  const characters = useStore(wuwaStage, (s) => s.characters);
  const shown = useStore(wuwaStage, (s) => s.shown);
  const loading = useStore(wuwaStage, (s) => s.loading);

  if (!open) {
    return (
      <aside className="hgrp-roster">
        <div className="hgrp-roster-collapsed hgrp-corner-pill hgrp-glass-panel">
          <Tooltip content="Characters">
            <Button
              size="1"
              variant="ghost"
              color="gray"
              onClick={() => wuwaLayout.setState({ rosterOpen: true })}
            >
              <Users size={13} />
              <span className="hgrp-mono">{characters.length}</span>
            </Button>
          </Tooltip>
        </div>
      </aside>
    );
  }

  const needle = query.trim().toLowerCase();
  const filtered = needle
    ? characters.filter(({ id }) => id.toLowerCase().includes(needle))
    : characters;
  return (
    <aside className="hgrp-roster" aria-label="Characters">
      <div className="hgrp-roster-card hgrp-glass-panel">
        <div className="hgrp-panel-header">
          <span className="hgrp-panel-title">
            <Users size={14} />
            <span>Characters</span>
            <Badge size="1" color="gray" variant="soft">
              {characters.length}
            </Badge>
          </span>
          <IconButton
            size="1"
            variant="ghost"
            color="gray"
            onClick={() => wuwaLayout.setState({ rosterOpen: false })}
            aria-label="Collapse"
          >
            <ChevronLeft size={14} />
          </IconButton>
        </div>
        <div style={{ padding: '8px 8px 2px' }}>
          <TextField.Root
            size="1"
            placeholder="Filter…"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          >
            <TextField.Slot>
              <Search size={12} />
            </TextField.Slot>
          </TextField.Root>
        </div>
        <div className="hgrp-roster-list">
          {filtered.map(({ id }) => (
            <div key={id} className={`hgrp-roster-item${id === shown ? ' on-stage focused' : ''}`}>
              <button
                type="button"
                className="hgrp-roster-focus-btn"
                title={id}
                onClick={() =>
                  void controls
                    .showCharacter(id)
                    .catch((error) => console.error(`[wuwa] ${id}:`, error))
                }
              >
                {id === loading ? (
                  <Loader2 size={12} className="hgrp-spin" />
                ) : (
                  <span className="hgrp-status-dot" />
                )}
                <span className="hgrp-roster-name">{id}</span>
              </button>
            </div>
          ))}
        </div>
      </div>
    </aside>
  );
}

function Inspector({ world }: { world: World }) {
  const open = useStore(wuwaLayout, (s) => s.inspectorOpen);
  const tab = useStore(wuwaLayout, (s) => s.inspectorTab);
  if (!open) return null;
  return (
    <aside className="hgrp-inspector hgrp-glass-panel" aria-label="Inspector">
      <div className="hgrp-panel-header">
        <span className="hgrp-panel-title">
          <Sliders size={14} />
          <span>Inspector</span>
        </span>
        <IconButton
          size="1"
          variant="ghost"
          color="gray"
          onClick={() => wuwaLayout.setState({ inspectorOpen: false })}
          aria-label="Close"
        >
          <X size={14} />
        </IconButton>
      </div>
      <Tabs.Root
        className="hgrp-inspector-tabs"
        value={tab}
        onValueChange={(value) => wuwaLayout.setState({ inspectorTab: value as InspectorTab })}
      >
        <Tabs.List size="1" className="hgrp-inspector-tablist">
          <Tabs.Trigger value="camera">Camera</Tabs.Trigger>
          <Tabs.Trigger value="scene">Scene</Tabs.Trigger>
        </Tabs.List>
        <div className="hgrp-inspector-scroll">
          {tab === 'camera' && <CameraTab world={world} />}
          {tab === 'scene' && <EntityInspector world={world} />}
        </div>
      </Tabs.Root>
    </aside>
  );
}

function CameraTab({ world }: { world: World }) {
  // Dragging in the viewport moves the orbit: the fields follow it
  const bump = useFrameTick();
  const entity = world.getEntitiesWithComponents([ActiveCameraTag])[0];
  const control = entity?.tryGetComponent(CameraControlComponent);
  const camera = entity?.tryGetComponent(Camera3DComponent);
  const transform = entity?.tryGetComponent(Transform3DComponent);
  if (!control || !camera || !transform) {
    return <div className="hgrp-readout-pill">No active camera</div>;
  }
  return (
    <LazyAccordion
      sections={[
        {
          id: 'views',
          title: 'Quick views',
          defaultOpen: true,
          render: () => <ViewFields views={cameraViews()} />,
        },
        {
          id: 'orbit',
          title: 'Orbit',
          defaultOpen: true,
          render: () => (
            <OrbitFields control={control} camera={camera} transform={transform} onChange={bump} />
          ),
        },
      ]}
    />
  );
}
