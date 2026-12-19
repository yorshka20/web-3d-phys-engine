import type { Outfit, WardrobeEntry } from '@ecs/wardrobe/outfit';
import { SelectField } from '../hgrp/components/ControlFields';
import { useText } from '../hgrp/components/hooks';

const TEXT = {
  whole: { zh: '整套', en: 'Whole outfit' },
  none: { zh: '不穿', en: 'None' },
  mixed: { zh: '混搭', en: 'Mixed' },
  loading: { zh: '加载中…', en: 'Loading…' },
};

// A select's value for nothing worn, and for items of several sources: no item or source is
// named so
const NONE = '-';
const MIXED = '~';

export interface WardrobeFieldsProps {
  // The models items come from, each with the name it is listed by
  sources: readonly { id: string; label: string }[];
  catalog: readonly WardrobeEntry[];
  outfit: Outfit;
  // A change of clothes is loading
  pending?: boolean;
  // The slots in the order they are listed in
  slots: readonly string[];
  slotName: (slot: string) => string;
  // Wears the item given for each slot named; '' empties the slot
  onWear: (change: Record<string, string>) => void;
}

/** What a body wears, the same in every workbench: a whole outfit of one source, then slot by slot. */
export function WardrobeFields(props: WardrobeFieldsProps) {
  const { sources, catalog, outfit, pending, slots, slotName, onWear } = props;
  const tx = useText();
  const names = new Map(sources.map((source) => [source.id, source.label]));
  const worn = Object.values(outfit);
  const itemsOf = (source: string) => catalog.filter((entry) => entry.source === source);
  const whole = sources.find((source) => {
    const items = itemsOf(source.id);
    return worn.length === items.length && items.every((item) => outfit[item.slot] === item.id);
  });
  return (
    <div className="hgrp-section-stack">
      {pending && <div className="hgrp-readout-pill">{tx(TEXT.loading)}</div>}
      <SelectField
        label={tx(TEXT.whole)}
        value={whole?.id ?? (worn.length === 0 ? NONE : MIXED)}
        options={[
          { value: NONE, label: tx(TEXT.none) },
          ...(whole || worn.length === 0 ? [] : [{ value: MIXED, label: tx(TEXT.mixed) }]),
          ...sources.map((source) => ({ value: source.id, label: source.label })),
        ]}
        onValueChange={(value) => {
          if (value === MIXED) return;
          const items = new Map(itemsOf(value).map((item) => [item.slot, item.id]));
          onWear(Object.fromEntries(slots.map((slot) => [slot, items.get(slot) ?? ''])));
        }}
      />
      {slots.length > 1 &&
        slots.map((slot) => (
          <SelectField
            key={slot}
            label={slotName(slot)}
            value={outfit[slot] ?? NONE}
            options={[
              { value: NONE, label: tx(TEXT.none) },
              ...catalog
                .filter((entry) => entry.slot === slot)
                .map((entry) => ({
                  value: entry.id,
                  label: names.get(entry.source) ?? entry.source,
                })),
            ]}
            onValueChange={(value) => onWear({ [slot]: value === NONE ? '' : value })}
          />
        ))}
    </div>
  );
}
