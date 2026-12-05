import { ToggleIconButton } from './ToggleIconButton';
import { Badge, Button, IconButton, Switch, TextField, Tooltip } from '@radix-ui/themes';
import { ChevronLeft, Loader2, Search, Swords, Users } from 'lucide-react';
import { useState } from 'react';
import { LoadBar, useLoads } from './LoadProgress';
import {
  setRosterOpen,
  showCharacter,
  toggleCharacterOnStage,
  toggleCharacterWeapon,
  useWorkbench,
} from '../store';
import { Portrait } from './Portrait';
import { useLocale } from '../../i18n/locale';
import { useMessages } from '../messages';

export function RosterPanel() {
  const [query, setQuery] = useState('');
  const characters = useWorkbench((state) => state.characters);
  const open = useWorkbench((state) => state.layout.rosterOpen);
  const controlling = useWorkbench((state) => state.control.controlled !== undefined);
  const loads = useLoads();
  const t = useMessages().roster;
  const locale = useLocale();
  const loadById = new Map(loads.map((load) => [load.assetId, load.progress]));
  const onStageCount = characters.filter((c) => c.onStage).length;

  // Under control the state machine panel takes the left edge; the roster folds to its pill
  if (!open || controlling) {
    return (
      <aside className="hgrp-roster">
        <div className="hgrp-roster-collapsed hgrp-corner-pill hgrp-glass-panel">
          <Tooltip content={t.expand}>
            <Button size="1" variant="ghost" color="gray" onClick={() => setRosterOpen(true)}>
              <Users size={13} />
              <span className="hgrp-mono">
                {onStageCount}/{characters.length}
              </span>
            </Button>
          </Tooltip>
        </div>
      </aside>
    );
  }

  // A name several folders share (a character's skins) is told apart by its folder
  const nameCounts = new Map<string, number>();
  for (const c of characters) nameCounts.set(c.name.en, (nameCounts.get(c.name.en) ?? 0) + 1);

  const normalized = query.trim().toLowerCase();
  const filtered = normalized
    ? characters.filter((c) =>
        [c.name.en, c.name.zh, c.label].some((text) => text.toLowerCase().includes(normalized)),
      )
    : characters;

  return (
    <aside className="hgrp-roster" aria-label={t.ariaLabel}>
      <div className="hgrp-roster-card hgrp-glass-panel">
        <div className="hgrp-panel-header">
          <span className="hgrp-panel-title">
            <Users size={14} />
            <span>{t.title}</span>
            <Badge size="1" color="gray" variant="soft">
              {onStageCount}/{characters.length}
            </Badge>
          </span>
          <IconButton
            size="1"
            variant="ghost"
            color="gray"
            onClick={() => setRosterOpen(false)}
            aria-label={t.collapse}
          >
            <ChevronLeft size={14} />
          </IconButton>
        </div>

        <div style={{ padding: '8px 8px 2px' }}>
          <TextField.Root
            size="1"
            placeholder={t.filter}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          >
            <TextField.Slot>
              <Search size={12} />
            </TextField.Slot>
          </TextField.Root>
        </div>

        <div className="hgrp-roster-list">
          {filtered.map((character) => {
            const cls = [
              'hgrp-roster-item',
              character.onStage ? 'on-stage' : '',
              character.focused ? 'focused' : '',
            ]
              .filter(Boolean)
              .join(' ');

            const name = character.name[locale];
            // The hover shows the name in the other language too
            const otherName = character.name[locale === 'zh' ? 'en' : 'zh'];
            const names = otherName === name ? name : `${name} ${otherName}`;
            return (
              <div key={character.assetId} className={cls}>
                <button
                  type="button"
                  className="hgrp-roster-focus-btn"
                  onClick={() => void showCharacter(character.assetId)}
                  title={`${names} (${character.label}) · ${character.onStage ? t.focus : t.loadAndFocus}`}
                >
                  {character.loading ? (
                    <Loader2 size={12} className="hgrp-spin" />
                  ) : (
                    <span className="hgrp-status-dot" />
                  )}
                  <Portrait portrait={character.portrait} className="hgrp-roster-portrait" />
                  <span className="hgrp-roster-name">{name}</span>
                  {nameCounts.get(character.name.en)! > 1 && (
                    <span className="hgrp-roster-code">{character.label}</span>
                  )}
                </button>

                {character.onStage && character.hasWeapons && (
                  <Tooltip content={character.weaponVisible ? t.hideWeapon : t.showWeapon}>
                    <ToggleIconButton
                      size="1"
                      pressed={character.weaponVisible}
                      color="amber"
                      onClick={() => toggleCharacterWeapon(character.assetId)}
                      aria-label={t.toggleWeapon(name)}
                    >
                      <Swords size={12} />
                    </ToggleIconButton>
                  </Tooltip>
                )}

                {loadById.has(character.assetId) && (
                  <LoadBar progress={loadById.get(character.assetId)!} />
                )}

                <Switch
                  size="1"
                  checked={character.onStage}
                  disabled={character.loading}
                  onCheckedChange={(checked) =>
                    void toggleCharacterOnStage(character.assetId, checked)
                  }
                  aria-label={t.showOnStage(name)}
                />
              </div>
            );
          })}
        </div>
      </div>
    </aside>
  );
}
