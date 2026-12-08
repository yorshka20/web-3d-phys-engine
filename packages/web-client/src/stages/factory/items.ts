import type { HGRPFactoryCatalog } from '@hgrp/formats/factory';

/** The groups items are shown in, by the game's inventory group (`HGRPFactoryItem.showing`). */
export const ITEM_GROUPS: readonly { readonly showing: number; readonly label: string }[] = [
  { showing: 1, label: '资源' },
  { showing: 4, label: '材料' },
  { showing: 2, label: '作物与种子' },
  { showing: 16, label: '植物' },
  { showing: 15, label: '采集物' },
  { showing: 5, label: '消耗品' },
  { showing: 17, label: '设施与摆件' },
  { showing: 18, label: '特殊道具' },
  { showing: 0, label: '其他' },
];

/** An item's group, an index into `ITEM_GROUPS`; an unknown group counts as the last. */
export function itemGroup(catalog: HGRPFactoryCatalog, item: string): number {
  const showing = catalog.items[item]?.showing;
  const group = ITEM_GROUPS.findIndex((g) => g.showing === showing);
  return group >= 0 ? group : ITEM_GROUPS.length - 1;
}

/** Every catalog item, in group order and the game's order within a group: a fixed rank each. */
export function itemRanks(catalog: HGRPFactoryCatalog): Map<string, number> {
  const key = (id: string) => {
    const sort = catalog.items[id].sort ?? [0, 0];
    return [itemGroup(catalog, id), sort[0], sort[1]];
  };
  const ids = Object.keys(catalog.items).sort((a, b) => {
    const ka = key(a);
    const kb = key(b);
    return ka[0] - kb[0] || ka[1] - kb[1] || ka[2] - kb[2] || a.localeCompare(b);
  });
  return new Map(ids.map((id, rank) => [id, rank]));
}
