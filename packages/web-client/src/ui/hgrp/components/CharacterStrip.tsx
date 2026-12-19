import { Loader2 } from 'lucide-react';
import { useEffect, useRef } from 'react';
import { showCharacter } from '../store';
import { useText, useWorkbench } from './hooks';
import { useMessages } from './messages';
import { Portrait } from './Portrait';

/**
 * The characters on stage as a row of head cards, those still loading among them, with the
 * current one ringed and named: a press makes a character the current one and frames it.
 */
export function CharacterStrip() {
  const characters = useWorkbench((state) => state.characters);
  const subjectId = useWorkbench((state) => state.subjectId);
  const current = useRef<HTMLButtonElement>(null);
  const t = useMessages().topBar;
  const tx = useText();

  useEffect(() => {
    current.current?.scrollIntoView({ inline: 'nearest', block: 'nearest' });
  }, [subjectId]);

  const present = characters.filter((character) => character.onStage || character.loading);
  if (present.length === 0) return null;
  return (
    <div className="hgrp-character-strip" role="group" aria-label={t.onStage}>
      {present.map((character) => {
        const isCurrent = character.assetId === subjectId;
        const name = tx(character.name);
        return (
          <button
            key={character.assetId}
            ref={isCurrent ? current : undefined}
            type="button"
            className={`hgrp-character-strip-item${isCurrent ? ' current' : ''}`}
            disabled={character.loading}
            onClick={() => void showCharacter(character.assetId)}
            title={`${name} (${character.label})`}
            aria-label={name}
            aria-pressed={isCurrent}
          >
            <Portrait
              portrait={character.portrait}
              className="hgrp-character-strip-portrait"
              fallback={name.slice(0, 1).toUpperCase()}
            />
            {character.loading && (
              <span className="hgrp-character-strip-loading">
                <Loader2 size={16} className="hgrp-spin" />
              </span>
            )}
            {isCurrent && <span className="hgrp-character-strip-name">{name}</span>}
          </button>
        );
      })}
    </div>
  );
}
