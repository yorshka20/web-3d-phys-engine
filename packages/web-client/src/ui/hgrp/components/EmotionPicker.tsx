import { Popover } from '@radix-ui/themes';
import { Command } from 'cmdk';
import { Search, Smile } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { hgrpEmotionName, setHGRPEmotion } from '@hgrp/prefabs/emotion';
import { hgrpCharacterModel } from '@hgrp/prefabs/character';
import { hgrpContent } from '../../../stages/hgrp/characters';
import { refitEditorFaces } from '../editor';
import { subjectHGRPCharacter } from '../store';
import { useMessages } from './messages';

// The emotions the face can rest in, once the library is read; empty without one
function useEmotionNames(): readonly string[] {
  const [names, setNames] = useState<readonly string[]>([]);
  useEffect(() => {
    let live = true;
    void hgrpContent()
      .emotions()
      .then((library) => live && setNames(Object.keys(library?.emotions ?? {}).sort()));
    return () => {
      live = false;
    };
  }, []);
  return names;
}

/** The subject's expression, beside the clip it plays: a searchable list of the library. */
export function EmotionPicker({ subjectId }: { subjectId: string }) {
  const names = useEmotionNames();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [, setTick] = useState(0);
  const t = useMessages().transport;
  const character = subjectHGRPCharacter();
  const rig = character && hgrpCharacterModel(character)?.facial;
  const current = character && hgrpEmotionName(character);

  const matched = useMemo(() => {
    const terms = query.toLowerCase().split(/\s+/).filter(Boolean);
    return names.filter((name) => terms.every((term) => name.includes(term)));
  }, [names, query]);

  if (!character || character.assetId !== subjectId || !rig || names.length === 0) return null;

  const choose = (name: string | undefined) => {
    setOpen(false);
    void setHGRPEmotion(hgrpContent(), character, name).then(() => {
      setTick((n) => n + 1);
      void refitEditorFaces();
    });
  };

  return (
    <Popover.Root
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) setQuery('');
      }}
    >
      <Popover.Trigger>
        <button
          type="button"
          className="hgrp-emotion-trigger"
          title={t.emotionHint}
          aria-label={t.emotionLabel}
        >
          <Smile size={13} style={{ flexShrink: 0, color: 'var(--hgrp-accent)' }} />
          <span className="hgrp-clip-trigger-name">{current}</span>
        </button>
      </Popover.Trigger>
      <Popover.Content
        className="hgrp-cmdk-popover hgrp-emotion-popover"
        side="top"
        align="start"
        sideOffset={8}
      >
        <Command shouldFilter={false}>
          <div className="hgrp-cmdk-input-wrap">
            <Search size={14} />
            <Command.Input
              value={query}
              onValueChange={setQuery}
              className="hgrp-cmdk-input"
              placeholder={t.emotionSearch}
            />
          </div>
          <Command.List className="hgrp-cmdk-list">
            <Command.Empty className="hgrp-cmdk-empty">{t.emotionNoMatch}</Command.Empty>
            {!query && (
              <Command.Item
                value="__resting"
                className={`hgrp-cmdk-item${current === rig.resting.name ? ' active' : ''}`}
                onSelect={() => choose(undefined)}
              >
                <span className="hgrp-clip-trigger-name">{t.emotionResting}</span>
                <span className="hgrp-cmdk-meta hgrp-mono">{rig.resting.name}</span>
              </Command.Item>
            )}
            {matched.map((name) => (
              <Command.Item
                key={name}
                value={name}
                className={`hgrp-cmdk-item${current === name ? ' active' : ''}`}
                onSelect={() => choose(name)}
              >
                <span className="hgrp-clip-trigger-name">{name}</span>
              </Command.Item>
            ))}
          </Command.List>
        </Command>
      </Popover.Content>
    </Popover.Root>
  );
}
