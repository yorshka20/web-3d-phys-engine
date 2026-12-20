import { Dialog, IconButton } from '@radix-ui/themes';
import { Camera, Gauge, PersonStanding, UserCog, Volume2, X } from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import { PROP_RATES, type PropRate } from '@ecs/systems/physics/props/protocol';
import type { CAMERA_HANDLING_PARAMS } from '../../camera/handling';
import { PREFERENCES, type PreferenceGroup, resetPreferences, setPreference } from '../preferences';
import { hasHGRPCutsceneLevels } from '../../../stages/hgrp/scenery';
import {
  resetClipCloth,
  loadSharedBodies,
  resetDisplayLayout,
  selectBodyPart,
  setCutsceneLevels,
  setFpsVisible,
  setPhysicsRate,
  setSettingsOpen,
} from '../store';
import { DisplayFields } from '../../workbench/DisplayFields';
import { MobilePassTimes } from '../../workbench/mobile/MobileShell';
import { BorrowedClothSwitch, OwnClothSwitch } from './ClothFields';
import { ResetButton, SelectField, SwitchField } from './ControlFields';
import {
  byWardrobeGroup,
  wardrobeGroupName,
  wardrobeSlotName,
  wardrobeSourceName,
} from '../wardrobeNames';
import { usePreferences, useText, useWorkbench } from './hooks';
import { useMessages } from './messages';
import { ParamFields } from './ParamFields';

type SettingsGroupId = 'display' | 'camera' | 'characters' | 'bodies' | 'sound';

const GROUP_ICONS: Record<SettingsGroupId, ReactNode> = {
  display: <Gauge size={14} />,
  camera: <Camera size={14} />,
  characters: <UserCog size={14} />,
  bodies: <PersonStanding size={14} />,
  sound: <Volume2 size={14} />,
};

const GROUPS: readonly SettingsGroupId[] = ['display', 'camera', 'characters', 'bodies', 'sound'];

/**
 * What the user has the workbench do on every visit, whatever the scene shows: quality and
 * performance, camera handling, how characters behave, how loud it is. What acts on the scene of the moment is
 * the inspector's.
 */
export function SettingsDialog() {
  const open = useWorkbench((state) => state.settingsOpen);
  const t = useMessages().settings;
  return (
    <Dialog.Root open={open} onOpenChange={setSettingsOpen}>
      <Dialog.Content className="hgrp-settings" maxWidth="640px" aria-describedby={undefined}>
        <div className="hgrp-settings-header">
          <Dialog.Title size="3" mb="0">
            {t.title}
          </Dialog.Title>
          <Dialog.Close>
            <IconButton size="1" variant="ghost" color="gray" aria-label={t.close}>
              <X size={14} />
            </IconButton>
          </Dialog.Close>
        </div>
        <SettingsBody />
      </Dialog.Content>
    </Dialog.Root>
  );
}

/**
 * The groups and the chosen group's fields. The dialog lays them side by side; `compact` (a
 * phone's sheet) puts the groups in a row above.
 */
export function SettingsBody({ compact = false }: { compact?: boolean }) {
  const [group, setGroup] = useState<SettingsGroupId>('display');
  const t = useMessages().settings;
  return (
    <div className={`hgrp-settings-body${compact ? ' hgrp-settings-body--compact' : ''}`}>
      <nav className="hgrp-settings-nav" aria-label={t.title}>
        {GROUPS.map((id) => (
          <button
            key={id}
            type="button"
            className={`hgrp-settings-nav-item${id === group ? ' is-active' : ''}`}
            onClick={() => setGroup(id)}
          >
            {GROUP_ICONS[id]}
            <span>{t.groups[id]}</span>
          </button>
        ))}
      </nav>
      <div className="hgrp-settings-content">
        <p className="hgrp-settings-intro">{t.intro}</p>
        {group === 'display' && <DisplaySettings compact={compact} />}
        {group === 'camera' && <CameraSettings />}
        {group === 'characters' && <CharacterSettings />}
        {group === 'bodies' && <BodySettings />}
        {group === 'sound' && <SoundSettings />}
      </div>
    </div>
  );
}

interface PreferenceFieldsProps {
  group: PreferenceGroup;
  labels: Readonly<Record<string, unknown>>;
  optionLabels?: Readonly<Record<string, string>>;
  fields?: readonly string[];
}

/** The controls of one group of preferences, or of the `fields` of it named. */
function PreferenceFields({ group, ...fields }: PreferenceFieldsProps) {
  const values = usePreferences((state) => state[group]);
  return (
    <ParamFields
      schema={PREFERENCES[group]}
      values={values}
      onChange={(name, value) => setPreference(group, name, value)}
      {...fields}
    />
  );
}

function SettingsSection({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="hgrp-settings-group">
      <h3 className="hgrp-settings-group-title">{title}</h3>
      <div className="hgrp-field-list">{children}</div>
    </section>
  );
}

function ResetGroup({ onClick }: { onClick: () => void }) {
  const t = useMessages().settings;
  return (
    <div className="hgrp-settings-group">
      <ResetButton label={t.reset} onClick={onClick} />
    </div>
  );
}

function DisplaySettings({ compact }: { compact: boolean }) {
  const m = useMessages();
  const t = m.performance;
  const layout = useWorkbench((state) => state.layout);
  return (
    <>
      <SettingsSection title={m.settings.quality}>
        <DisplayFields fields={['pixelRatio']} />
        <p className="hgrp-settings-hint">{t.pixelRatioHint}</p>
      </SettingsSection>
      <SettingsSection title={m.settings.performance}>
        <SwitchField
          label={m.settings.performancePanel}
          checked={layout.fpsVisible}
          onCheckedChange={setFpsVisible}
        />
        {compact && layout.fpsVisible && <MobilePassTimes />}
        <DisplayFields fields={['frameCap']} />
        <SelectField
          label={t.physicsRate}
          value={String(layout.physicsRate)}
          options={PROP_RATES.map((option) => ({ value: String(option), label: t.hz(option) }))}
          onValueChange={(value) => setPhysicsRate(Number(value) as PropRate)}
        />
        <p className="hgrp-settings-hint">{t.physicsRateHint}</p>
        {hasHGRPCutsceneLevels() && (
          <>
            <SwitchField
              label={m.cutscene.levels}
              checked={layout.cutsceneLevels}
              onCheckedChange={setCutsceneLevels}
            />
            <p className="hgrp-settings-hint">{m.cutscene.levelsHint}</p>
          </>
        )}
        <PreferenceFields group="passes" labels={t.passFields} />
        <p className="hgrp-settings-hint">{t.depthPrepassHint}</p>
      </SettingsSection>
      <ResetGroup
        onClick={() => {
          resetDisplayLayout();
          resetPreferences('display');
          resetPreferences('image');
          resetPreferences('passes');
        }}
      />
    </>
  );
}

function CameraSettings() {
  const m = useMessages();
  const section = (title: string, fields: readonly (keyof typeof CAMERA_HANDLING_PARAMS)[]) => (
    <SettingsSection title={title}>
      <PreferenceFields group="camera" labels={m.camera} fields={fields} />
    </SettingsSection>
  );
  return (
    <>
      {section(m.settings.sensitivity, [
        'rotationSensitivity',
        'zoomSensitivity',
        'panSensitivity',
        'moveSpeed',
      ])}
      {section(m.settings.gestures, ['enableRotation', 'enableZoom', 'enablePan'])}
      {section(m.settings.limits, ['minDistance', 'maxDistance', 'near', 'far'])}
      <ResetGroup onClick={() => resetPreferences('camera')} />
    </>
  );
}

// A body part's value for the body's own: no item is named so
const BODY_OWN = '-';

/** What the bodies that characters share are where a wearer has nothing on. */
function BodySettings() {
  const t = useMessages().settings;
  const tx = useText();
  const bodies = useWorkbench((state) => state.bodies);
  useEffect(() => void loadSharedBodies(), []);
  if (!bodies) return <p className="hgrp-settings-hint">{t.bodiesLoading}</p>;
  return (
    <>
      <p className="hgrp-settings-hint">{t.bodiesHint}</p>
      {bodies.map((body) => (
        <SettingsSection key={body.id} title={tx(wardrobeSourceName(body.id))}>
          {body.slots.length === 0 && <p className="hgrp-settings-hint">{t.noBodyParts}</p>}
          {body.slots.map(({ slot, part, items }) => (
            <SelectField
              key={slot}
              label={tx(wardrobeSlotName(slot))}
              value={part || BODY_OWN}
              options={[
                { value: BODY_OWN, label: t.bodyOwn },
                ...[...items]
                  .sort((a, b) => byWardrobeGroup(a.source, b.source))
                  .map(({ id, source }) => ({
                    value: id,
                    label: tx(wardrobeSourceName(source)),
                    group: tx(wardrobeGroupName(source)),
                  })),
              ]}
              onValueChange={(item) =>
                void selectBodyPart(body.id, slot, item === BODY_OWN ? '' : item)
              }
            />
          ))}
        </SettingsSection>
      ))}
    </>
  );
}

function SoundSettings() {
  const t = useMessages().settings;
  return (
    <>
      <SettingsSection title={t.volume}>
        <PreferenceFields group="sound" labels={t.volumes} />
      </SettingsSection>
      <ResetGroup onClick={() => resetPreferences('sound')} />
    </>
  );
}

function CharacterSettings() {
  const m = useMessages();
  return (
    <>
      <SettingsSection title={m.settings.cloth}>
        <OwnClothSwitch />
        <BorrowedClothSwitch />
        <p className="hgrp-settings-hint">{m.character.clothHint}</p>
      </SettingsSection>
      <SettingsSection title={m.settings.control}>
        <PreferenceFields group="control" labels={m.camera} />
      </SettingsSection>
      <ResetGroup
        onClick={() => {
          resetClipCloth();
          resetPreferences('control');
        }}
      />
    </>
  );
}
