import { Transform3DComponent } from '@ecs/components/physics/Transform3DComponent';
import { ActiveCameraTag } from '@ecs/components/rendering/camera/ActiveCameraTag';
import { Camera3DComponent } from '@ecs/components/rendering/camera/Camera3DComponent';
import { CameraControlComponent } from '@ecs/components/rendering/camera/CameraControlComponent';
import type { World } from '@ecs/core/ecs/World';
import {
  Badge,
  Button,
  DropdownMenu,
  IconButton,
  Select,
  Tabs,
  TextField,
  Theme,
  Tooltip,
} from '@radix-ui/themes';
import {
  Camera,
  ChevronLeft,
  Compass,
  Focus,
  Gauge,
  Languages,
  Loader2,
  Lock,
  LockOpen,
  RotateCcw,
  ScanFace,
  Search,
  Sliders,
  Users,
  X,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import { useStore } from 'zustand';
import { createStore } from 'zustand/vanilla';
import { type WuwaControls, wuwaStage } from '../../stages/wuwa';
import { OrbitFields } from '../camera/OrbitFields';
import { ViewFields } from '../camera/ViewFields';
import { CAMERA_VIEW_PRESETS, cameraViews } from '../camera/views';
import { LazyAccordion } from '../hgrp/components/ControlFields';
import { useText } from '../hgrp/components/hooks';
import { LanguageMenuContent } from '../hgrp/components/LanguageMenu';
import { useMessages } from '../hgrp/components/messages';
import { PerformancePanel } from '../hgrp/components/PerformancePanel';
import { ToggleIconButton } from '../hgrp/components/ToggleIconButton';
import { ViewGizmo } from '../hgrp/components/ViewGizmo';
import { ShortcutsButton } from '../hgrp/components/ShortcutsButton';
import { ShortcutsDialog } from '../hgrp/components/ShortcutsDialog';
import { EntityInspector } from '../inspector/EntityInspector';
import { useFrameTick } from '../useFrameTick';
import {
  BackdropFields,
  BloomFields,
  EnvironmentFields,
  ImageFilterFields,
  LightingFields,
  PostFields,
} from '../workbench/sceneFields';
import { captureScene } from '../workbench/screenshot';

type InspectorTab = 'stage' | 'scene' | 'camera' | 'debug';

interface WuwaLayout {
  rosterOpen: boolean;
  inspectorOpen: boolean;
  inspectorTab: InspectorTab;
  fpsVisible: boolean;
  shortcutsOpen: boolean;
}

export const wuwaLayout = createStore<WuwaLayout>()(() => ({
  rosterOpen: true,
  inspectorOpen: false,
  inspectorTab: 'stage',
  fpsVisible: false,
  shortcutsOpen: false,
}));

export function WuwaApp({ controls }: { controls: WuwaControls }) {
  const shortcutsOpen = useStore(wuwaLayout, (s) => s.shortcutsOpen);
  return (
    <Theme appearance="dark" accentColor="amber" grayColor="slate" radius="medium" scaling="90%">
      <div className="hgrp-workbench">
        <TopBar />
        <Roster controls={controls} />
        <SiteCorner />
        <ViewportCorner />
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
  const m = useMessages();
  const t = m.inspector;
  if (!open) return null;
  return (
    <aside className="hgrp-inspector hgrp-glass-panel" aria-label="Inspector">
      <div className="hgrp-panel-header">
        <span className="hgrp-panel-title">
          <Sliders size={14} />
          <span>{t.title}</span>
        </span>
        <IconButton
          size="1"
          variant="ghost"
          color="gray"
          onClick={() => wuwaLayout.setState({ inspectorOpen: false })}
          aria-label={t.close}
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
          <Tabs.Trigger value="stage">{t.tabs.stage}</Tabs.Trigger>
          <Tabs.Trigger value="scene">{t.tabs.scene}</Tabs.Trigger>
          <Tabs.Trigger value="camera">{t.tabs.camera}</Tabs.Trigger>
          <Tabs.Trigger value="debug">{t.tabs.debug}</Tabs.Trigger>
        </Tabs.List>
        <div className="hgrp-inspector-scroll">
          {tab === 'stage' && <StageTab />}
          {tab === 'scene' && <SceneTab />}
          {tab === 'camera' && <CameraTab world={world} />}
          {tab === 'debug' && <EntityInspector world={world} text={m.scene} />}
        </div>
      </Tabs.Root>
    </aside>
  );
}

function CameraTab({ world }: { world: World }) {
  // Dragging in the viewport moves the orbit: the fields follow it
  const bump = useFrameTick();
  const t = useMessages().camera;
  const tx = useText();
  const entity = world.getEntitiesWithComponents([ActiveCameraTag])[0];
  const control = entity?.tryGetComponent(CameraControlComponent);
  const camera = entity?.tryGetComponent(Camera3DComponent);
  const transform = entity?.tryGetComponent(Transform3DComponent);
  if (!control || !camera || !transform) {
    return <div className="hgrp-readout-pill">{t.noCamera}</div>;
  }
  return (
    <LazyAccordion
      sections={[
        {
          id: 'views',
          title: t.quickViews,
          defaultOpen: true,
          render: () => (
            <ViewFields views={cameraViews()} text={t} presetLabel={(view) => tx(view.label)} />
          ),
        },
        {
          id: 'orbit',
          title: t.orbit,
          defaultOpen: true,
          render: () => (
            <OrbitFields
              control={control}
              camera={camera}
              transform={transform}
              text={t}
              onChange={bump}
            />
          ),
        },
      ]}
    />
  );
}

const VIEWS = cameraViews;

function TopBar() {
  const [viewKey, setViewKey] = useState('');
  const shown = useStore(wuwaStage, (s) => s.shown);
  const locked = useCameraLocked();
  const m = useMessages();
  const t = m.topBar;
  const tx = useText();
  return (
    <header className="hgrp-topbar-wrap">
      <div className="hgrp-topbar hgrp-glass-panel">
        <div className="hgrp-topbar-group">
          <span className="hgrp-brand-dot" />
          <Badge size="1" color={shown ? 'amber' : 'gray'} variant="soft">
            {shown || t.stage}
          </Badge>
        </div>
        <span className="hgrp-divider-v" />
        <div className="hgrp-topbar-group">
          <Tooltip content={t.viewPreset}>
            <span className="hgrp-select-prefix">
              <Compass size={13} />
            </span>
          </Tooltip>
          <Select.Root
            size="1"
            value={viewKey}
            onValueChange={(value) => {
              VIEWS().preset(value);
              setViewKey('');
            }}
          >
            <Select.Trigger variant="ghost" placeholder={t.viewPlaceholder} />
            <Select.Content position="popper">
              {CAMERA_VIEW_PRESETS.map((view) => (
                <Select.Item key={view.id} value={view.id}>
                  {view.key ? `${tx(view.label)} (${view.key})` : tx(view.label)}
                </Select.Item>
              ))}
            </Select.Content>
          </Select.Root>
        </div>
        <span className="hgrp-divider-v" />
        <div className="hgrp-topbar-group">
          <Tooltip content={t.frame}>
            <IconButton
              size="1"
              variant="ghost"
              color="gray"
              onClick={() => VIEWS().focus()}
              aria-label={t.frameLabel}
            >
              <Focus size={14} />
            </IconButton>
          </Tooltip>
          <Tooltip content={t.face}>
            <IconButton
              size="1"
              variant="ghost"
              color="gray"
              onClick={() => VIEWS().face()}
              aria-label={t.faceLabel}
            >
              <ScanFace size={14} />
            </IconButton>
          </Tooltip>
          <Tooltip content={locked ? t.locked : t.lock}>
            <ToggleIconButton
              size="1"
              pressed={locked}
              onClick={() => VIEWS().setLocked(!locked)}
              aria-label={t.lockLabel}
            >
              {locked ? <Lock size={14} /> : <LockOpen size={14} />}
            </ToggleIconButton>
          </Tooltip>
          <Tooltip content={t.resetCamera}>
            <IconButton
              size="1"
              variant="ghost"
              color="gray"
              onClick={() => VIEWS().reset()}
              aria-label={t.resetCameraLabel}
            >
              <RotateCcw size={14} />
            </IconButton>
          </Tooltip>
          <Tooltip content={t.screenshot}>
            <IconButton
              size="1"
              variant="ghost"
              color="gray"
              onClick={() => void captureScene(`wuwa-${shown || 'stage'}`)}
              aria-label={t.screenshotLabel}
            >
              <Camera size={14} />
            </IconButton>
          </Tooltip>
        </div>
      </div>
    </header>
  );
}

function useCameraLocked(): boolean {
  const [locked, setLocked] = useState(() => VIEWS().isLocked());
  useEffect(() => VIEWS().onChange(() => setLocked(VIEWS().isLocked())), []);
  return locked;
}

/** The page's controls in the top-right corner: the inspector, the readings, the language. */
function SiteCorner() {
  const m = useMessages();
  const t = m.corner;
  const inspectorOpen = useStore(wuwaLayout, (s) => s.inspectorOpen);
  const fpsVisible = useStore(wuwaLayout, (s) => s.fpsVisible);
  return (
    <nav className="hgrp-site-corner hgrp-corner-pill hgrp-glass-panel" aria-label={t.ariaLabel}>
      <Tooltip content={t.inspector}>
        <ToggleIconButton
          size="1"
          pressed={inspectorOpen}
          onClick={() => wuwaLayout.setState({ inspectorOpen: !inspectorOpen })}
          aria-label={t.inspectorLabel}
        >
          <Sliders size={13} />
        </ToggleIconButton>
      </Tooltip>
      <Tooltip content={m.settings.performancePanel}>
        <ToggleIconButton
          size="1"
          pressed={fpsVisible}
          onClick={() => wuwaLayout.setState({ fpsVisible: !fpsVisible })}
          aria-label={m.settings.performancePanel}
        >
          <Gauge size={13} />
        </ToggleIconButton>
      </Tooltip>
      <span className="hgrp-divider-v" />
      <DropdownMenu.Root>
        <Tooltip content={m.common.language}>
          <DropdownMenu.Trigger>
            <IconButton size="1" variant="ghost" color="gray" aria-label={m.common.language}>
              <Languages size={13} />
            </IconButton>
          </DropdownMenu.Trigger>
        </Tooltip>
        <LanguageMenuContent />
      </DropdownMenu.Root>
    </nav>
  );
}

/** The view gizmo and, when switched on, the performance readings, under the site corner. */
function ViewportCorner() {
  const inspectorOpen = useStore(wuwaLayout, (s) => s.inspectorOpen);
  const fpsVisible = useStore(wuwaLayout, (s) => s.fpsVisible);
  return (
    <div
      className={`hgrp-viewport-corner${inspectorOpen ? ' hgrp-viewport-corner--beside-inspector' : ''}`}
    >
      <ViewGizmo />
      {fpsVisible && <PerformancePanel />}
    </div>
  );
}

/** The picture: the light and the post chain. */
function StageTab() {
  const bump = useBump();
  const t = useMessages().stage;
  return (
    <LazyAccordion
      sections={[
        {
          id: 'lighting',
          title: t.lighting,
          defaultOpen: true,
          render: () => <LightingFields onChange={bump} />,
        },
        { id: 'post', title: t.post, render: () => <PostFields onChange={bump} /> },
        { id: 'image-filters', title: t.imageFilters, render: () => <ImageFilterFields /> },
        { id: 'bloom', title: t.bloom, render: () => <BloomFields onChange={bump} /> },
      ]}
    />
  );
}

/** What is around the character: the sky and its light, the backdrop. */
function SceneTab() {
  const bump = useBump();
  const t = useMessages().stage;
  return (
    <LazyAccordion
      sections={[
        {
          id: 'environment',
          title: t.environment,
          defaultOpen: true,
          render: () => <EnvironmentFields onChange={bump} />,
        },
        { id: 'backdrop', title: t.backdrop, render: () => <BackdropFields onChange={bump} /> },
      ]}
    />
  );
}

function useBump(): () => void {
  const [, setTick] = useState(0);
  return () => setTick((n) => n + 1);
}
