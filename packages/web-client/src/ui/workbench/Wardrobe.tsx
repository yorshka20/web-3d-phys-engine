import { useState } from 'react';
import type { Outfit, WardrobeEntry } from '@ecs/wardrobe/outfit';
import { SelectField } from '../hgrp/components/ControlFields';
import { useText } from '../hgrp/components/hooks';

const TEXT = {
  whole: { zh: '整套', en: 'Whole outfit' },
  none: { zh: '不穿', en: 'None' },
  mixed: { zh: '混搭', en: 'Mixed' },
  loading: { zh: '加载中…', en: 'Loading…' },
};

// A select's value for nothing worn, and for items of several sources: no source is named so
const NONE = '';
const MIXED = '~';

export interface WardrobeFieldsProps {
  // The models items come from, in the order they are listed in, each with the name it is listed
  // by and the heading it is listed under; those of one group follow one another
  sources: readonly { id: string; label: string; group?: string }[];
  catalog: readonly WardrobeEntry[];
  outfit: Outfit;
  // What is put on where nothing was taken off before: the body's own clothes
  own?: Outfit;
  // Slots that a whole outfit changes only where its source has something for them, and that
  // taking everything off leaves as they are
  keptSlots?: readonly string[];
  // Slots that are never empty: their rows have a choice and no switch
  filledSlots?: readonly string[];
  // What the row that picks everything of one source is called, where a slot has the usual name
  wholeName?: string;
  // A change of clothes is loading
  pending?: boolean;
  // The slots in the order they are listed in
  slots: readonly string[];
  slotName: (slot: string) => string;
  // What an item is listed by in its slot; the name of its source where not given
  itemName?: (entry: WardrobeEntry) => string;
  // Wears the item given for each slot named; '' empties the slot
  onWear: (change: Record<string, string>) => void;
}

/**
 * What a body wears, the same in every workbench: a whole outfit of one source, where a source
 * brings items for several slots, then slot by slot. The switch of a row takes off what it names
 * and puts the same on again.
 */
export function WardrobeFields(props: WardrobeFieldsProps) {
  const {
    sources,
    catalog,
    outfit,
    own = {},
    wholeName,
    pending,
    slots,
    slotName,
    itemName,
    onWear,
    keptSlots = [],
    filledSlots = [],
  } = props;
  const tx = useText();
  // What was last worn in each slot, and before everything was taken off
  const [last, setLast] = useState<Outfit>({});
  const [lastWhole, setLastWhole] = useState<Outfit>();
  const wear = (change: Record<string, string>) => {
    setLast({ ...last, ...outfit });
    onWear(change);
  };
  const isKept = (slot: string) => keptSlots.includes(slot);
  const clothesOf = (worn: Outfit) => Object.entries(worn).filter(([slot]) => !isKept(slot));
  const worn = clothesOf(outfit);
  const itemsOf = (source: string) => catalog.filter((entry) => entry.source === source);
  const hasSets = sources.some((source) => itemsOf(source.id).length > 1);
  const whole = sources.find((source) => {
    const items = itemsOf(source.id);
    return (
      worn.every(([slot]) => items.some((item) => item.slot === slot)) &&
      items.length > 0 &&
      items.every((item) => outfit[item.slot] === item.id)
    );
  });
  const wearAll = (items: ReadonlyMap<string, string>) => {
    const changed = slots.filter((slot) => items.has(slot) || !isKept(slot));
    wear(Object.fromEntries(changed.map((slot) => [slot, items.get(slot) ?? ''])));
  };
  const wearSource = (source: string) =>
    wearAll(new Map(itemsOf(source).map((item) => [item.slot, item.id])));
  const toggleAll = (on: boolean) => {
    if (!on) {
      setLastWhole(outfit);
      wearAll(new Map());
      return;
    }
    const clothes = clothesOf(lastWhole ?? own);
    if (clothes.length > 0) wearAll(new Map(clothes));
    else wearSource(sources.find((source) => itemsOf(source.id).length > 1)!.id);
  };
  return (
    <div className="hgrp-section-stack">
      {pending && <div className="hgrp-readout-pill">{tx(TEXT.loading)}</div>}
      {hasSets && (
        <SelectField
          label={wholeName ?? tx(TEXT.whole)}
          value={whole?.id ?? (worn.length === 0 ? NONE : MIXED)}
          placeholder={tx(TEXT.none)}
          options={[
            ...(whole || worn.length === 0 ? [] : [{ value: MIXED, label: tx(TEXT.mixed) }]),
            ...sources.map(({ id, label, group }) => ({ value: id, label, group })),
          ]}
          onValueChange={(value) => {
            if (value !== MIXED) wearSource(value);
          }}
          toggle={{ checked: worn.length > 0, onCheckedChange: toggleAll }}
        />
      )}
      {slots.map((slot) => {
        const options = sources.flatMap(({ id, label, group }) =>
          itemsOf(id)
            .filter((entry) => entry.slot === slot)
            .map((entry) => ({ value: entry.id, label: itemName?.(entry) ?? label, group })),
        );
        return (
          <SelectField
            key={slot}
            label={slotName(slot)}
            value={outfit[slot] ?? NONE}
            placeholder={tx(TEXT.none)}
            options={options}
            onValueChange={(item) => wear({ [slot]: item })}
            toggle={
              filledSlots.includes(slot)
                ? undefined
                : {
                    checked: outfit[slot] !== undefined,
                    onCheckedChange: (on) =>
                      wear({ [slot]: on ? (last[slot] ?? own[slot] ?? options[0].value) : '' }),
                  }
            }
          />
        );
      })}
    </div>
  );
}
