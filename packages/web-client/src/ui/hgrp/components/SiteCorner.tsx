import { IconButton, Select, Tooltip } from '@radix-ui/themes';
import { Gamepad2, Gauge, HelpCircle, Info, Languages, LogOut } from 'lucide-react';
import { setLocale } from '../../i18n/locale';
import { LOCALES, type Locale } from '../../i18n/text';
import { useMessages } from './messages';
import {
  enterControl,
  exitControl,
  setAboutOpen,
  setFpsVisible,
  setInspectorOpen,
  setInspectorTab,
  setShortcutsOpen,
} from '../store';
import { useLocale, useText, useWorkbench } from './hooks';
import { ToggleIconButton } from './ToggleIconButton';

/**
 * The page's own controls in the top-right corner, apart from the tools that act on the scene:
 * control mode in and out, the language, the key list and the About notice. The inspector sits
 * under it.
 */
export function SiteCorner() {
  const locale = useLocale();
  const m = useMessages();
  const t = m.corner;
  const tx = useText();
  const control = useWorkbench((state) => state.control);
  const fpsVisible = useWorkbench((state) => state.layout.fpsVisible);
  const subjectName = useWorkbench((state) => state.subjectName);
  const controlLabel = control.controlled
    ? m.camera.exitControl
    : m.camera.controlSubject(subjectName ? tx(subjectName) : '');
  const toggleControl = () => {
    if (control.controlled) exitControl();
    else if (control.bodyTypes.length === 0) void enterControl();
    else {
      // A subject without battle data needs its locomotion set chosen, which the camera tab asks
      setInspectorTab('camera');
      setInspectorOpen(true);
    }
  };
  return (
    <nav className="hgrp-site-corner hgrp-corner-pill hgrp-glass-panel" aria-label={t.ariaLabel}>
      <Tooltip content={controlLabel}>
        <ToggleIconButton
          size="1"
          pressed={control.controlled !== undefined}
          disabled={!control.controlled && !control.available}
          onClick={toggleControl}
          aria-label={controlLabel}
        >
          {control.controlled ? <LogOut size={13} /> : <Gamepad2 size={13} />}
        </ToggleIconButton>
      </Tooltip>
      <span className="hgrp-divider-v" />
      <Tooltip content={m.common.language}>
        <span className="hgrp-select-prefix">
          <Languages size={13} />
        </span>
      </Tooltip>
      <Select.Root size="1" value={locale} onValueChange={(value) => setLocale(value as Locale)}>
        <Select.Trigger variant="ghost" aria-label={m.common.language}>
          {LOCALES.find(({ id }) => id === locale)?.short}
        </Select.Trigger>
        <Select.Content position="popper">
          {LOCALES.map(({ id, label }) => (
            <Select.Item key={id} value={id}>
              {label}
            </Select.Item>
          ))}
        </Select.Content>
      </Select.Root>
      <span className="hgrp-divider-v" />
      <Tooltip content={t.fps}>
        <ToggleIconButton
          size="1"
          pressed={fpsVisible}
          onClick={() => setFpsVisible(!fpsVisible)}
          aria-label={t.fps}
        >
          <Gauge size={13} />
        </ToggleIconButton>
      </Tooltip>
      <Tooltip content={t.shortcuts}>
        <IconButton
          size="1"
          variant="ghost"
          color="gray"
          onClick={() => setShortcutsOpen(true)}
          aria-label={t.shortcutsLabel}
        >
          <HelpCircle size={13} />
        </IconButton>
      </Tooltip>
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
