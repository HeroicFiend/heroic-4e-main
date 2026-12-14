/**
 * 0.8.351 (H-GIFT2): what the table's item browser hands on — a campaign gift (the DM gives an item to a character)
 * or an item a player found (they add it to their own character). Both carry the same item description as a 0.8.349
 * homebrew gift (`CampaignGift` minus the addressing): a compendium row becomes `itemRef.packId: ''` with no snapshot
 * (the compendium serves its rules); a homebrew row carries its entry's display fields and the converted bundle the
 * character's homebrew snapshot keeps, as GiveItemModal builds it. Pure: the component does the reads.
 */
import type { CampaignGift, FirestoreHomebrewEntry } from '@heroic4e/shared';

export type GiftItem = Pick<CampaignGift, 'itemRef' | 'itemName' | 'itemFields' | 'itemSnapshot'>;

/** A compendium row from the item browser (useEquipmentFilters' EquipmentItem, the fields this needs). */
export interface BrowserItemRow {
  id: string;
  internalId: string;
  name: string;
  category?: string | null;
  magicItemType: string | null;
  rarity: string | null;
  itemSlot: string | null;
  goldCost: number | null;
  level: number | null;
  shortDescription: string | null;
}

/** True when the browser row is a homebrew entry (`homebrew:<pack>:<entry>`); returns its ids. */
export function homebrewRowIds(row: Pick<BrowserItemRow, 'internalId' | 'id'>): { packId: string; entryId: string; rootId: string } | null {
  const raw = String(row.internalId || row.id || '').split('#')[0];
  const m = /^homebrew:([^:]+):(.+)$/.exec(raw);
  return m ? { packId: m[1], entryId: m[2], rootId: raw } : null;
}

export function compendiumGiftItem(row: BrowserItemRow): GiftItem {
  return {
    itemRef: { packId: '', entryId: row.id || row.internalId, rootId: row.internalId || row.id },
    itemName: row.name,
    itemFields: {
      category: String(row.category ?? 'item'),
      magicItemType: row.magicItemType ?? null,
      itemSlot: row.itemSlot ?? null,
      rarity: row.rarity ?? null,
      level: row.level ?? null,
      goldCost: row.goldCost ?? null,
      fields: {},
      description: row.shortDescription ?? '',
    },
    itemSnapshot: { entries: [], packName: '' },
  };
}

export function homebrewGiftItem(
  ids: { packId: string; entryId: string; rootId: string },
  entry: Pick<FirestoreHomebrewEntry, 'name' | 'category' | 'magicItemType' | 'itemSlot' | 'rarity' | 'level' | 'goldCost' | 'fields' | 'description'>,
  packName: string,
  bundle: unknown[],
): GiftItem {
  return {
    itemRef: { packId: ids.packId, entryId: ids.entryId, rootId: ids.rootId },
    itemName: entry.name,
    itemFields: {
      category: entry.category,
      magicItemType: entry.magicItemType ?? null,
      itemSlot: entry.itemSlot ?? null,
      rarity: entry.rarity ?? null,
      level: entry.level ?? null,
      goldCost: entry.goldCost ?? null,
      fields: entry.fields ?? {},
      description: entry.description ?? '',
    },
    itemSnapshot: { entries: bundle, packName },
  };
}
