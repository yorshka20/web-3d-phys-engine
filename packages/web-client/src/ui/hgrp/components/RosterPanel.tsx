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
  WorkbenchSnapshot,
} from '../store';

interface RosterPanelProps {
  snapshot: WorkbenchSnapshot;
}

export function RosterPanel({ snapshot }: RosterPanelProps) {
  const [query, setQuery] = useState('');
  const loads = useLoads();
  const loadById = new Map(loads.map((load) => [load.assetId, load.progress]));
  const onStageCount = snapshot.characters.filter((c) => c.onStage).length;

  // Under control the state machine panel takes the left edge; the roster folds to its pill
  if (!snapshot.layout.rosterOpen || snapshot.control.controlled) {
    return (
      <aside className="hgrp-roster">
        <div className="hgrp-roster-collapsed hgrp-corner-pill hgrp-glass-panel">
          <Tooltip content="Expand character roster">
            <Button size="1" variant="ghost" color="gray" onClick={() => setRosterOpen(true)}>
              <Users size={13} />
              <span className="hgrp-mono">
                {onStageCount}/{snapshot.characters.length}
              </span>
            </Button>
          </Tooltip>
        </div>
      </aside>
    );
  }

  const normalized = query.trim().toLowerCase();
  const filtered = normalized
    ? snapshot.characters.filter((c) => c.label.toLowerCase().includes(normalized))
    : snapshot.characters;

  return (
    <aside className="hgrp-roster" aria-label="Character roster">
      <div className="hgrp-roster-card hgrp-glass-panel">
        <div className="hgrp-panel-header">
          <span className="hgrp-panel-title">
            <Users size={14} />
            <span>Characters</span>
            <Badge size="1" color="gray" variant="soft">
              {onStageCount}/{snapshot.characters.length}
            </Badge>
          </span>
          <IconButton
            size="1"
            variant="ghost"
            color="gray"
            onClick={() => setRosterOpen(false)}
            aria-label="Collapse roster"
          >
            <ChevronLeft size={14} />
          </IconButton>
        </div>

        <div style={{ padding: '8px 8px 2px' }}>
          <TextField.Root
            size="1"
            placeholder="Filter characters…"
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

            return (
              <div key={character.assetId} className={cls}>
                <button
                  type="button"
                  className="hgrp-roster-focus-btn"
                  onClick={() => void showCharacter(character.assetId)}
                  title={character.onStage ? 'Focus character' : 'Load and focus character'}
                >
                  {character.loading ? (
                    <Loader2 size={12} className="hgrp-spin" />
                  ) : (
                    <span className="hgrp-status-dot" />
                  )}
                  <span className="hgrp-roster-name">{character.label}</span>
                </button>

                {character.onStage && character.hasWeapons && (
                  <Tooltip content={character.weaponVisible ? 'Hide weapon' : 'Show weapon'}>
                    <ToggleIconButton
                      size="1"
                      pressed={character.weaponVisible}
                      color="amber"
                      onClick={() => toggleCharacterWeapon(character.assetId)}
                      aria-label={`Toggle weapon for ${character.label}`}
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
                  aria-label={`Show ${character.label} on stage`}
                />
              </div>
            );
          })}
        </div>
      </div>
    </aside>
  );
}
