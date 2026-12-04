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

// cmdk mounts every item it is given, so a list longer than this is cut and asks for a
// narrower category or a search instead
const LIST_LIMIT = 400;

const OWN = 'own';
const ALL = 'all';

interface ClipEntry {
  clip: WorkbenchClip;
  category: ClipCategory;
  // Lowercased name, group and category: what the search matches against
  key: string;
}

interface ClipBrowserProps {
  clips: readonly WorkbenchClip[];
  subjectLabel: string;
  currentClip: string;
  onSelect: (name: string) => void;
}

// The clip's own file name: a pool entry from another folder is named `<folder>/<clip>`
function fileName(clip: WorkbenchClip): string {
  return clip.name.slice(clip.name.lastIndexOf('/') + 1);
}

function categoryLabel(id: ClipCategoryId): string {
  return CLIP_CATEGORIES.find((category) => category.id === id)?.label ?? id;
}

const CATEGORY_ORDER = new Map(CLIP_CATEGORIES.map((category, index) => [category.id, index]));

/**
 * The clip picker: the pool narrowed by where the clips come from (this character, a shared
 * body-type set, another character, everything), then by what they are for (clipCategories),
 * then by a search; the list is grouped by the finer kind within each category.
 */
export function ClipBrowser({ clips, subjectLabel, currentClip, onSelect }: ClipBrowserProps) {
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
      .map(({ clip, category }) => ({
        clip,
        category,
        key: `${category.tail} ${category.group} ${categoryLabel(category.category)}`.toLowerCase(),
      }));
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
          a.category.group.localeCompare(b.category.group) ||
          a.clip.name.localeCompare(b.clip.name),
      );
    const shown = listed.slice(0, LIST_LIMIT);
    const byGroup = new Map<string, ClipEntry[]>();
    for (const entry of shown) {
      const heading =
        category === ALL
          ? `${categoryLabel(entry.category.category)} · ${entry.category.group}`
          : entry.category.group;
      const list = byGroup.get(heading);
      if (list) list.push(entry);
      else byGroup.set(heading, [entry]);
    }
    return { byGroup: [...byGroup], hidden: listed.length - shown.length };
  }, [matched, category]);

  const sourceLabel =
    source === OWN
      ? subjectLabel
      : source === ALL
        ? 'every character'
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
            placeholder={`Search ${sourceLabel}'s clips`}
          />
        </div>
        <Select.Root size="1" value={source} onValueChange={setSource}>
          <Select.Trigger className="hgrp-clip-browser-source" aria-label="Clips from" />
          <Select.Content position="popper" className="hgrp-clip-browser-source-menu">
            <Select.Item value={OWN}>{subjectLabel}</Select.Item>
            <Select.Item value={ALL}>Every character</Select.Item>
            {sources.bodyTypes.length > 0 && (
              <Select.Group>
                <Select.Label>Shared body type</Select.Label>
                {sources.bodyTypes.map((folder) => (
                  <Select.Item key={folder} value={folder}>
                    {folder.replace('_common/', '')}
                  </Select.Item>
                ))}
              </Select.Group>
            )}
            {sources.characters.length > 0 && (
              <Select.Group>
                <Select.Label>Other characters</Select.Label>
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
        <nav className="hgrp-clip-browser-rail" aria-label="Clip categories">
          <button
            type="button"
            className="hgrp-clip-browser-category"
            aria-pressed={category === ALL}
            onClick={() => setCategory(ALL)}
          >
            <span>All</span>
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
                <span>{label}</span>
                <span className="hgrp-mono">{count}</span>
              </button>
            );
          })}
        </nav>

        <Command.List className="hgrp-cmdk-list hgrp-clip-browser-list">
          <Command.Empty className="hgrp-cmdk-empty">
            {query ? 'No clip matches the search here' : 'No clips in this category'}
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
                    {!clip.drivesBody && <span className="hgrp-cmdk-badge">overlay</span>}
                    {clip.bodyStill ? (
                      <span
                        className="hgrp-cmdk-badge warn"
                        title="Humanoid clip, but this character has no Avatar: only the secondary bones move"
                      >
                        no avatar
                      </span>
                    ) : (
                      clip.humanoid && <span className="hgrp-cmdk-badge muted">humanoid</span>
                    )}
                    {clip.duration !== undefined && (
                      <span className="hgrp-mono">{clip.duration.toFixed(2)}s</span>
                    )}
                  </span>
                </Command.Item>
              ))}
            </Command.Group>
          ))}
          {groups.hidden > 0 && (
            <div className="hgrp-cmdk-empty">
              {groups.hidden} more — pick a category or search to narrow the list
            </div>
          )}
        </Command.List>
      </div>
    </Command>
  );
}
