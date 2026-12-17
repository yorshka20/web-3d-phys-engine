import { Switch, Tooltip } from '@radix-ui/themes';
import { ChevronDown, ChevronRight, Loader2, Play } from 'lucide-react';
import { useEffect, useMemo, useRef } from 'react';
import type { HGRPCutsceneRow } from '@hgrp/formats/cutscene';
import { lastCutscene, openCutscene } from '../cutscene';
import { cutsceneGroups, GACHA_GROUP } from '../cutsceneGroups';
import { gameText } from '../../i18n/text';
import { setCutsceneLevels, toggleCutsceneGroup } from '../store';
import { useCutscenes, useText, useWorkbench } from './hooks';
import { useMessages } from './messages';
import { Portrait } from './Portrait';

/**
 * What a cutscene is called: a performance, after the character who gives it; a scene of the story,
 * after the mission it plays in; one made twice, with the protagonist it is made for.
 */
export function useCutsceneName(): (row: HGRPCutsceneRow) => string {
  const characters = useWorkbench((state) => state.characters);
  const tx = useText();
  const { protagonist: versions } = useMessages().cutscene;
  return ({ name, code, kind, actors, protagonist, mission }) => {
    const actor = characters.find(({ label }) => label === actors[0]);
    if (kind === 'gacha' && actor) return tx(actor.name);
    const title = mission && code ? `${tx(gameText(mission.name))} ${code}` : name;
    return protagonist ? `${title} · ${versions[protagonist]}` : title;
  };
}

/**
 * The set's cutscenes by chapter, the performances a group of their own, to play one. A group folds;
 * a search looks into the folded ones too. It opens on the one last played.
 */
export function CutsceneList({ query }: { query: string }) {
  const list = useCutscenes((state) => state.list);
  const opening = useCutscenes((state) => state.opening);
  const characters = useWorkbench((state) => state.characters);
  const folded = useWorkbench((state) => state.layout.foldedCutscenes);
  const levels = useWorkbench((state) => state.layout.cutsceneLevels);
  const nameOf = useCutsceneName();
  const tx = useText();
  const t = useMessages().cutscene;
  const last = useRef<HTMLButtonElement>(null);
  const portraits = useMemo(
    () => new Map(characters.map(({ label, portrait }) => [label, portrait])),
    [characters],
  );
  useEffect(() => {
    void last.current?.scrollIntoView({ block: 'center' });
  }, []);

  const terms = query.toLowerCase().split(/\s+/).filter(Boolean);
  const matched = list.filter((row) => {
    const text =
      `${nameOf(row)} ${row.name} ${row.id} ${row.chapter?.name.cn ?? ''} ${row.chapter?.name.en ?? ''}`.toLowerCase();
    return terms.every((term) => text.includes(term));
  });
  const groups = cutsceneGroups(
    matched,
    characters.map(({ label }) => label),
  );
  return (
    <div className="hgrp-roster-list">
      {list.some(({ kind }) => kind === 'story') && (
        <Tooltip content={t.levelsHint}>
          <label className="hgrp-cutscene-levels">
            {t.levels}
            <Switch size="1" checked={levels} onCheckedChange={setCutsceneLevels} />
          </label>
        </Tooltip>
      )}
      {matched.length === 0 && <div className="hgrp-cmdk-empty">{t.noMatch}</div>}
      {groups.map(({ id, name, rows }) => {
        const open = terms.length > 0 || !folded.includes(id);
        return (
          <section key={id} className="hgrp-cutscene-group">
            <button
              type="button"
              className="hgrp-cutscene-group-head"
              aria-expanded={open}
              disabled={terms.length > 0}
              onClick={() => toggleCutsceneGroup(id)}
            >
              {open ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
              <span className="hgrp-roster-name">
                {name ? tx(name) : id === GACHA_GROUP ? t.groups.gacha : t.groups.unfiled}
              </span>
              <span className="hgrp-cmdk-meta hgrp-mono">{rows.length}</span>
            </button>
            {open &&
              rows.map((row) => {
                const played = row.id === lastCutscene();
                return (
                  <button
                    key={row.id}
                    ref={played ? last : undefined}
                    type="button"
                    className={`hgrp-roster-item hgrp-cutscene-item on-stage${played ? ' focused' : ''}`}
                    onClick={() => openCutscene(row.id)}
                    aria-label={t.play(nameOf(row))}
                  >
                    {opening?.id === row.id ? (
                      <Loader2 size={12} className="hgrp-spin" />
                    ) : (
                      <Play size={12} className="hgrp-cutscene-play" />
                    )}
                    <Portrait
                      portrait={portraits.get(row.actors[0])}
                      className="hgrp-roster-portrait"
                    />
                    <span className="hgrp-roster-name">{nameOf(row)}</span>
                    <span className="hgrp-cmdk-meta hgrp-mono">{row.duration.toFixed(1)} s</span>
                  </button>
                );
              })}
          </section>
        );
      })}
    </div>
  );
}
