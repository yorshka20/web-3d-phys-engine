import { Transform3DComponent } from '@ecs/components/physics/Transform3DComponent';
import { ActiveCameraTag } from '@ecs/components/rendering/camera/ActiveCameraTag';
import { Camera3DComponent } from '@ecs/components/rendering/camera/Camera3DComponent';
import { CameraControlComponent } from '@ecs/components/rendering/camera/CameraControlComponent';
import type { World } from '@ecs/core/ecs/World';
import { Badge, DropdownMenu, IconButton, Select, Tabs, Theme, Tooltip } from '@radix-ui/themes';
import {
  Camera,
  Compass,
  Eye,
  Focus,
  Gauge,
  Info,
  Languages,
  Lock,
  LockOpen,
  RotateCcw,
  ScanFace,
  Sliders,
  X,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import { useStore } from 'zustand';
import { createStore } from 'zustand/vanilla';
import {
  canToggleWuwaFirstPerson,
  toggleWuwaFirstPerson,
  type WuwaControls,
  wuwaOrbitViews,
  wuwaPortrait,
  wuwaStage,
} from '../../stages/wuwa';
import { Portrait } from '../hgrp/components/Portrait';
import { wuwaCharacterName, wuwaSkinName } from '../../stages/wuwa/manifest';
import { OrbitFields } from '../camera/OrbitFields';
import { ViewFields } from '../camera/ViewFields';
import { CAMERA_VIEW_PRESETS, cameraViews } from '../camera/views';
import { LazyAccordion } from '../hgrp/components/ControlFields';
import { useLocale, useText } from '../hgrp/components/hooks';
import { AboutDialog } from '../hgrp/components/AboutDialog';
import { WUWA_ABOUT } from './aboutText';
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
import { ClipBrowser } from '../workbench/ClipBrowser';
import { EmptyStageHint } from '../workbench/EmptyStageHint';
import {
  LoadBar,
  LoadCard,
  LoadDetail,
  LoadStack,
  ProgressBar,
  loadFraction,
  loadPhaseText,
} from '../workbench/LoadProgress';
import { RosterPanel } from '../workbench/Roster';
import { CalibrationFields } from './CalibrationFields';
import { CharacterTab } from './CharacterTab';
import { captureScene } from '../workbench/screenshot';
import { Transport } from '../workbench/Transport';

type InspectorTab = 'stage' | 'character' | 'scene' | 'camera' | 'debug';

interface WuwaLayout {
  rosterOpen: boolean;
  inspectorOpen: boolean;
  inspectorTab: InspectorTab;
  transportOpen: boolean;
  fpsVisible: boolean;
  shortcutsOpen: boolean;
  // The notice opens by itself until a visitor has closed it once
  aboutOpen: boolean;
}

export const wuwaLayout = createStore<WuwaLayout>()(() => ({
  rosterOpen: true,
  inspectorOpen: false,
  inspectorTab: 'stage',
  transportOpen: true,
  fpsVisible: false,
  shortcutsOpen: false,
  aboutOpen: !noticeAcknowledged(),
}));

const NOTICE_STORAGE_KEY = 'wuwa.notice-acknowledged.v1';

function noticeAcknowledged(): boolean {
  try {
    return localStorage.getItem(NOTICE_STORAGE_KEY) === '1';
  } catch {
    return false;
  }
}

function setAboutOpen(open: boolean): void {
  if (!open) {
    try {
      localStorage.setItem(NOTICE_STORAGE_KEY, '1');
    } catch {
      // storage unavailable: the notice shows again next visit
    }
  }
  wuwaLayout.setState({ aboutOpen: open });
}

export function WuwaApp({ controls }: { controls: WuwaControls }) {
  const shortcutsOpen = useStore(wuwaLayout, (s) => s.shortcutsOpen);
  const aboutOpen = useStore(wuwaLayout, (s) => s.aboutOpen);
  const locale = useLocale();
  return (
    <Theme appearance="dark" accentColor="amber" grayColor="slate" radius="medium" scaling="90%">
      <div className="hgrp-workbench">
        <LoadToast />
        <TopBar />
        <EmptyHint />
        <Roster controls={controls} />
        <SiteCorner />
        <ViewportCorner />
        <Inspector controls={controls} />
        <WuwaTransport controls={controls} />
        <AboutDialog open={aboutOpen} onOpenChange={setAboutOpen} text={WUWA_ABOUT[locale]} />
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
  const open = useStore(wuwaLayout, (s) => s.rosterOpen);
  const characters = useStore(wuwaStage, (s) => s.characters);
  const onStage = useStore(wuwaStage, (s) => s.onStage);
  const loading = useStore(wuwaStage, (s) => s.loading);
  const progress = useStore(wuwaStage, (s) => s.progress);
  const focused = useStore(wuwaStage, (s) => s.focused);
  const report = (id: string) => (error: unknown) => console.error(`[wuwa] ${id}:`, error);
  return (
    <RosterPanel
      entries={characters.map((entry) => ({
        id: entry.id,
        name: wuwaCharacterName(entry),
        title: `${wuwaCharacterName(entry)} (${entry.id})`,
        search: [entry.id, wuwaCharacterName(entry), wuwaSkinName(entry) ?? ''],
        onStage: onStage.includes(entry.id),
        focused: entry.id === focused,
        loading: loading.includes(entry.id),
        leading: <Portrait portrait={wuwaPortrait(entry)} className="hgrp-roster-portrait" />,
        trailing:
          loading.includes(entry.id) &&
          (progress[entry.id] ? (
            <LoadBar progress={progress[entry.id]} />
          ) : (
            <ProgressBar value={undefined} />
          )),
      }))}
      open={open}
      onOpenChange={(rosterOpen) => wuwaLayout.setState({ rosterOpen })}
      onShow={(id) => void controls.showCharacter(id).catch(report(id))}
      onToggle={(id, next) => void controls.setOnStage(id, next).catch(report(id))}
    />
  );
}

function Inspector({ controls }: { controls: WuwaControls }) {
  const { world } = controls;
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
          <Tabs.Trigger value="character">{t.tabs.character}</Tabs.Trigger>
          <Tabs.Trigger value="scene">{t.tabs.scene}</Tabs.Trigger>
          <Tabs.Trigger value="camera">{t.tabs.camera}</Tabs.Trigger>
          <Tabs.Trigger value="debug">{t.tabs.debug}</Tabs.Trigger>
        </Tabs.List>
        <div className="hgrp-inspector-scroll">
          {tab === 'stage' && <StageTab />}
          {tab === 'character' && <CharacterTab controls={controls} />}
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

// A view asked of the orbit camera takes it back from a character's eyes
const VIEWS = wuwaOrbitViews;

function TopBar() {
  const [viewKey, setViewKey] = useState('');
  const shown = useStore(wuwaStage, (s) => {
    const entry = s.characters.find((character) => character.id === s.focused);
    return entry ? wuwaCharacterName(entry) : '';
  });
  const locked = useCameraLocked();
  const firstPerson = useStore(wuwaStage, (s) => s.firstPerson);
  const hasSubject = useStore(wuwaStage, () => canToggleWuwaFirstPerson());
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
          <Tooltip content={t.firstPerson}>
            <ToggleIconButton
              size="1"
              pressed={firstPerson}
              disabled={!hasSubject}
              onClick={toggleWuwaFirstPerson}
              aria-label={t.firstPersonLabel}
            >
              <Eye size={14} />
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
      <Tooltip content={t.about}>
        <IconButton
          size="1"
          variant="ghost"
          color="gray"
          onClick={() => setAboutOpen(true)}
          aria-label={t.aboutLabel}
        >
          <Info size={13} />
        </IconButton>
      </Tooltip>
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
  const tx = useText();
  return (
    <LazyAccordion
      sections={[
        {
          id: 'lighting',
          title: t.lighting,
          defaultOpen: true,
          render: () => <LightingFields onChange={bump} />,
        },
        {
          id: 'calibration',
          title: tx({ zh: '卡通着色校准', en: 'Toon calibration' }),
          render: () => <CalibrationFields onChange={bump} />,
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

/** The clip transport of the character the camera keys act on. */
function WuwaTransport({ controls }: { controls: WuwaControls }) {
  const focused = useStore(wuwaStage, (s) => s.focused || s.onStage[0] || '');
  const clips = useStore(wuwaStage, (s) => s.clips[focused]);
  const playback = useStore(wuwaStage, (s) => s.playback[focused]);
  const open = useStore(wuwaLayout, (s) => s.transportOpen);
  const m = useMessages();
  if (!focused || !playback) return null;
  const duration = clips?.find((clip) => clip.name === playback.clip)?.duration ?? 0;
  const report = (error: unknown) => console.error(`[wuwa] ${focused}:`, error);
  const usePlayhead = () => {
    useFrameTick();
    return controls.playhead(focused);
  };
  return (
    <Transport
      clip={playback.clip}
      playing={playback.playing}
      loop={playback.loop}
      duration={duration}
      open={open}
      onOpenChange={(transportOpen) => wuwaLayout.setState({ transportOpen })}
      onPlaying={(playing) => controls.setPlayback(focused, { playing })}
      onLoop={(loop) => controls.setPlayback(focused, { loop })}
      onSeek={(time) => controls.seek(focused, time)}
      speed={{
        value: playback.speed,
        onChange: (speed) => controls.setPlayback(focused, { speed }),
      }}
      usePlayhead={usePlayhead}
      clipPicker={(close) => (
        <ClipBrowser
          clips={clips ?? []}
          placeholder={m.clips.search(focused)}
          bindPose
          currentClip={playback.clip}
          onSelect={(name) => {
            void controls.playClip(focused, name).catch(report);
            close();
          }}
        />
      )}
    />
  );
}

// A load sweeps until the loader's first report of it
function LoadToast() {
  const loading = useStore(wuwaStage, (s) => s.loading);
  const progress = useStore(wuwaStage, (s) => s.progress);
  const t = useMessages().load;
  if (loading.length === 0) return null;
  return (
    <LoadStack>
      {loading.map((id) => {
        const load = progress[id];
        return (
          <LoadCard
            key={id}
            label={t.loading(id)}
            value={load && loadFraction(load)}
            details={load && <LoadDetail>{loadPhaseText(load, t)}</LoadDetail>}
          />
        );
      })}
    </LoadStack>
  );
}

function EmptyHint() {
  const staged = useStore(wuwaStage, (s) => s.onStage.length > 0 || s.loading.length > 0);
  const rosterOpen = useStore(wuwaLayout, (s) => s.rosterOpen);
  if (staged) return null;
  return (
    <EmptyStageHint
      rosterOpen={rosterOpen}
      onOpenRoster={() => wuwaLayout.setState({ rosterOpen: true })}
    />
  );
}
