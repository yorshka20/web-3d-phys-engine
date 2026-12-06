import { IconButton, Select, Tooltip } from '@radix-ui/themes';
import { HelpCircle, Info, Languages } from 'lucide-react';
import { setLocale, useLocale } from '../../i18n/locale';
import { LOCALES, type Locale } from '../../i18n/text';
import { useMessages } from '../messages';
import { setAboutOpen, setShortcutsOpen } from '../store';

/**
 * The page's own controls in the top-right corner, apart from the tools that act on the scene:
 * the language, the key list and the About notice. The inspector sits under it.
 */
export function SiteCorner() {
  const locale = useLocale();
  const m = useMessages();
  const t = m.corner;
  return (
    <nav className="hgrp-site-corner hgrp-corner-pill hgrp-glass-panel" aria-label={t.ariaLabel}>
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
