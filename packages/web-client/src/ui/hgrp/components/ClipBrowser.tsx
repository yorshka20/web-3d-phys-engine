import { Select } from '@radix-ui/themes';
import { Command } from 'cmdk';
import { Search } from 'lucide-react';
import { useMemo, useState } from 'react';
import {
  categorizeClip,
  CLIP_CATEGORIES,
  ClipCategory,
  ClipCategoryId,
  isWorldTwinOfCharacterInfoClip,
} from '../clipCategories';
import { WorkbenchClip } from '../store';
import type { Text } from '../../i18n/text';
import { useLocale } from '../../i18n/locale';
import { useMessages } from '../messages';

// cmdk mounts every item it is given, so a list longer than this is cut and asks for a
// narrower category or a search instead
const LIST_LIMIT = 400;

const OWN = 'own';
const ALL = 'all';

interface ClipEntry {
  clip: WorkbenchClip;
  category: ClipCategory;
  // Lowercased name, group and category in every language: what the search matches against
  key: string;
}

interface ClipBrowserProps {
  clips: readonly WorkbenchClip[];
  // The subject's name as the list shows it
  subjectName: string;
  currentClip: string;
  onSelect: (name: string) => void;
}

// The clip's own file name: a pool entry from another folder is named `<folder>/<clip>`
function fileName(clip: WorkbenchClip): string {
  return clip.name.slice(clip.name.lastIndexOf('/') + 1);
}

function categoryLabel(id: ClipCategoryId): Text {
  return CLIP_CATEGORIES.find((category) => category.id === id)!.label;
}

const CATEGORY_ORDER = new Map(CLIP_CATEGORIES.map((category, index) => [category.id, index]));

/**
 * The clip picker: the pool narrowed by where the clips come from (this character, a shared
 * body-type set, another character, everything), then by what they are for (clipCategories),
 * then by a search; the list is grouped by the finer kind within each category.
 */
export function ClipBrowser({ clips, subjectName, currentClip, onSelect }: ClipBrowserProps) {
  const t = useMessages().clips;
  const locale = useLocale();
  const entries = useMemo<ClipEntry[]>(() => {
    const namesByFolder = new Map<string, Set<string>>();
    for (const clip of clips) {
      const names = namesByFolder.get(clip.folder) ?? new Set<string>();
      names.add(fileName(clip));
      namesByFolder.set(clip.folder, names);
    }
    return clips
      .filter(
        (clip) => !isWorldTwinOfCharacterInfoClip(fileName(clip), namesByFolder.get(clip.folder)!),
      )
      .map((clip) => ({ clip, category: categorizeClip(fileName(clip)) }))
      .filter(({ category }) => category.category !== 'unlisted')
      .map(({ clip, category }) => {
        const label = categoryLabel(category.category);
        return {
          clip,
          category,
          key: [category.tail, category.group.en, category.group.zh, label.en, label.zh]
            .join(' ')
            .toLowerCase(),
        };
      });
  }, [clips]);

  const sources = useMemo(() => {
    const folders = [...new Set(clips.filter((clip) => !clip.own).map((clip) => clip.folder))];
    return {
      bodyTypes: folders.filter((folder) => folder.startsWith('_common/')).sort(),
      characters: folders.filter((folder) => !folder.startsWith('_common/')).sort(),
    };
  }, [clips]);

  const current = entries.find((entry) => entry.clip.name === currentClip);
  const [source, setSource] = useState<string>(
    current && !current.clip.own ? current.clip.folder : OWN,
  );
  const [category, setCategory] = useState<ClipCategoryId | typeof ALL>(
    current?.category.category ?? ALL,
  );
  const [query, setQuery] = useState('');

  const inSource = useMemo(
    () =>
      entries.filter((entry) =>
        source === ALL ? true : source === OWN ? entry.clip.own : entry.clip.folder === source,
      ),
    [entries, source],
  );

  const matched = useMemo(() => {
    const terms = query.toLowerCase().split(/\s+/).filter(Boolean);
    return terms.length === 0
      ? inSource
      : inSource.filter((entry) => terms.every((term) => entry.key.includes(term)));
  }, [inSource, query]);

  const counts = useMemo(() => {
    const byCategory = new Map<ClipCategoryId, number>();
    for (const entry of matched) {
      byCategory.set(entry.category.category, (byCategory.get(entry.category.category) ?? 0) + 1);
    }
    return byCategory;
  }, [matched]);

  const groups = useMemo(() => {
    const listed = matched
      .filter((entry) => category === ALL || entry.category.category === category)
      .sort(
        (a, b) =>
          CATEGORY_ORDER.get(a.category.category)! - CATEGORY_ORDER.get(b.category.category)! ||
          a.category.group.en.localeCompare(b.category.group.en) ||
          a.clip.name.localeCompare(b.clip.name),
      );
    const shown = listed.slice(0, LIST_LIMIT);
    const byGroup = new Map<string, ClipEntry[]>();
    for (const entry of shown) {
      const heading =
        category === ALL
          ? `${categoryLabel(entry.category.category)[locale]} · ${entry.category.group[locale]}`
          : entry.category.group[locale];
      const list = byGroup.get(heading);
      if (list) list.push(entry);
      else byGroup.set(heading, [entry]);
    }
    return { byGroup: [...byGroup], hidden: listed.length - shown.length };
  }, [matched, category, locale]);

  const sourceLabel =
    source === OWN
      ? subjectName
      : source === ALL
        ? t.everyCharacterSource
        : source.replace('_common/', '');

  return (
    <Command shouldFilter={false} className="hgrp-clip-browser">
      <div className="hgrp-clip-browser-head">
        <div className="hgrp-cmdk-input-wrap">
          <Search size={14} />
          <Command.Input
            value={query}
            onValueChange={setQuery}
            className="hgrp-cmdk-input"
            placeholder={t.search(sourceLabel)}
          />
        </div>
        <Select.Root size="1" value={source} onValueChange={setSource}>
          <Select.Trigger className="hgrp-clip-browser-source" aria-label={t.sourceLabel} />
          <Select.Content position="popper" className="hgrp-clip-browser-source-menu">
            <Select.Item value={OWN}>{subjectName}</Select.Item>
            <Select.Item value={ALL}>{t.everyCharacter}</Select.Item>
            {sources.bodyTypes.length > 0 && (
              <Select.Group>
                <Select.Label>{t.sharedBodyType}</Select.Label>
                {sources.bodyTypes.map((folder) => (
                  <Select.Item key={folder} value={folder}>
                    {folder.replace('_common/', '')}
                  </Select.Item>
                ))}
              </Select.Group>
            )}
            {sources.characters.length > 0 && (
              <Select.Group>
                <Select.Label>{t.otherCharacters}</Select.Label>
                {sources.characters.map((folder) => (
                  <Select.Item key={folder} value={folder}>
                    {folder}
                  </Select.Item>
                ))}
              </Select.Group>
            )}
          </Select.Content>
        </Select.Root>
      </div>

      <div className="hgrp-clip-browser-body">
        <nav className="hgrp-clip-browser-rail" aria-label={t.categories}>
          <button
            type="button"
            className="hgrp-clip-browser-category"
            aria-pressed={category === ALL}
            onClick={() => setCategory(ALL)}
          >
            <span>{t.all}</span>
            <span className="hgrp-mono">{matched.length}</span>
          </button>
          {CLIP_CATEGORIES.map(({ id, label }) => {
            const count = counts.get(id) ?? 0;
            if (count === 0 && category !== id) return null;
            return (
              <button
                key={id}
                type="button"
                className="hgrp-clip-browser-category"
                aria-pressed={category === id}
                onClick={() => setCategory(id)}
              >
                <span>{label[locale]}</span>
                <span className="hgrp-mono">{count}</span>
              </button>
            );
          })}
        </nav>

        <Command.List className="hgrp-cmdk-list hgrp-clip-browser-list">
          <Command.Empty className="hgrp-cmdk-empty">
            {query ? t.noMatch : t.emptyCategory}
          </Command.Empty>
          {groups.byGroup.map(([heading, items]) => (
            <Command.Group key={heading} heading={heading}>
              {items.map(({ clip, category: kind }) => (
                <Command.Item
                  key={clip.name}
                  value={clip.name}
                  title={clip.name}
                  className={`hgrp-cmdk-item${currentClip === clip.name ? ' active' : ''}`}
                  onSelect={() => onSelect(clip.name)}
                >
                  <span className="hgrp-clip-trigger-name">
                    {source === ALL && !clip.own && (
                      <span className="hgrp-clip-browser-folder">{clip.folder}</span>
                    )}
                    {kind.tail}
                  </span>
                  <span className="hgrp-cmdk-meta">
                    {!clip.drivesBody && <span className="hgrp-cmdk-badge">{t.overlay}</span>}
                    {clip.bodyStill ? (
                      <span className="hgrp-cmdk-badge warn" title={t.noAvatarHint}>
                        {t.noAvatar}
                      </span>
                    ) : (
                      clip.humanoid && <span className="hgrp-cmdk-badge muted">{t.humanoid}</span>
                    )}
                    {clip.duration !== undefined && (
                      <span className="hgrp-mono">{clip.duration.toFixed(2)}s</span>
                    )}
                  </span>
                </Command.Item>
              ))}
            </Command.Group>
          ))}
          {groups.hidden > 0 && <div className="hgrp-cmdk-empty">{t.more(groups.hidden)}</div>}
        </Command.List>
      </div>
    </Command>
  );
}
