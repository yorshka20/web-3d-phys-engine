import { useStore } from 'zustand';
import { type WuwaControls, wuwaStage, type WuwaWardrobeState } from '../../stages/wuwa';
import { SelectField } from '../hgrp/components/ControlFields';
import { useText } from '../hgrp/components/hooks';

const TEXT = {
  whole: { zh: '整套', en: 'Whole outfit' },
  none: { zh: '不穿', en: 'None' },
  mixed: { zh: '混搭', en: 'Mixed' },
  loading: { zh: '加载中…', en: 'Loading…' },
  empty: { zh: '这个体型的衣柜是空的', en: 'This body type has no wardrobe' },
};

// A select's value for nothing worn, and for items of several sources: no item or source is
// named so
const NONE = '-';
const MIXED = '~';

// The order the slots are listed in, head to foot; a slot not named here follows them
const SLOTS = [
  'face',
  'hair',
  'bangs',
  'hair_ornaments',
  'headwear',
  'neckwear',
  'top',
  'underlayer',
  'sleeves',
  'gloves',
  'cape',
  'ribbons',
  'accessories',
  'bottoms',
  'skirt',
  'leg_accessory',
  'stockings',
  'shoes',
  'mark',
];
const place = (slot: string) => SLOTS.indexOf(slot) + 1 || SLOTS.length + 1;

type Source = WuwaWardrobeState['sources'][number];

interface WardrobeProps {
  id: string;
  controls: WuwaControls;
  slotName: (slot: string) => string;
}

/** What a complete body wears: in each slot an item of its body type's catalog. */
export function Wardrobe({ id, controls, slotName }: WardrobeProps) {
  const wardrobe = useStore(wuwaStage, (s) => s.wardrobes[id]);
  const tx = useText();
  if (!wardrobe) return null;
  const { sources, catalog, outfit } = wardrobe;
  if (catalog.length === 0) return <div className="hgrp-readout-pill">{tx(TEXT.empty)}</div>;
  // An item is named by the model it comes from, as the roster names a character
  // (manifest.ts wuwaCharacterName)
  const sourceName = (source: Source) => {
    const name = source.name?.zh ?? source.name?.en ?? source.id;
    const skin = source.skin?.default === false ? source.skin.name : undefined;
    const look = skin?.zh ?? skin?.en;
    return look ? `${name} · ${look}` : name;
  };
  const names = new Map(sources.map((source) => [source.id, sourceName(source)]));
  const slots = [...new Set(catalog.map((entry) => entry.slot))].sort(
    (a, b) => place(a) - place(b),
  );
  const worn = Object.values(outfit);
  const itemsOf = (source: string) => catalog.filter((entry) => entry.source === source);
  const whole = sources.find((source) => {
    const items = itemsOf(source.id);
    return worn.length === items.length && items.every((item) => outfit[item.slot] === item.id);
  });
  const wear = (change: Record<string, string>) =>
    controls.wear(id, change).catch((error) => console.error(`[wuwa] ${id}: wardrobe`, error));
  return (
    <div className="hgrp-section-stack">
      {wardrobe.pending && <div className="hgrp-readout-pill">{tx(TEXT.loading)}</div>}
      <SelectField
        label={tx(TEXT.whole)}
        value={whole?.id ?? (worn.length === 0 ? NONE : MIXED)}
        options={[
          { value: NONE, label: tx(TEXT.none) },
          ...(whole || worn.length === 0 ? [] : [{ value: MIXED, label: tx(TEXT.mixed) }]),
          ...sources.map((source) => ({ value: source.id, label: names.get(source.id)! })),
        ]}
        onValueChange={(value) => {
          if (value === MIXED) return;
          const items = new Map(itemsOf(value).map((item) => [item.slot, item.id]));
          void wear(Object.fromEntries(slots.map((slot) => [slot, items.get(slot) ?? ''])));
        }}
      />
      {slots.map((slot) => (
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
          onValueChange={(value) => void wear({ [slot]: value === NONE ? '' : value })}
        />
      ))}
    </div>
  );
}
