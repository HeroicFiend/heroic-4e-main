/**
 * A homebrew item as an inventory row — the shape the Gear step's own Buy writes (EquipmentStep.vue selectItem), for
 * the two routes that add a homebrew item WITHOUT the Gear step's picker:
 *
 *  - the compendium's "Add to Character" (stores/builder-v3.ts addEquipmentByEntryId). 0.8.362 (
 *    aS91guVB): a homebrew entry opens on its own page, which had no add button, and the store's add read the
 *    official server only, so a homebrew id came back "Item not found";
 *  - the .dnd4e import (utils/importDnd4e.ts). 0.8.362 (rDFVv6dE): the loot importer resolved gear by name
 *    against the official server only, so a .part's own base weapon ("Quillwood Longbow") and its magic weapon
 *    ("Stormstring +2") came in as two bare name-only rows, unpaired, with no details.
 *
 * Pure: the caller reads the entry (and, for an item built on a compendium base, that base) and hands both in.
 */
import { buildPropertyEffects } from '@heroic4e/shared/rules/itemProperties.js';
import { homebrewItemDetail, homebrewEnhancement, homebrewMundaneWeapon, homebrewMundaneArmor } from './homebrewWeapon.js';

/** What the row builder reads off a homebrew entry (a bridge ListItem or a `getHomebrewEntryDetail` entry). */
export interface HomebrewItemSource {
  id?: string | null;
  internalId?: string | null;
  name: string;
  category?: string | null;
  magicItemType?: string | null;
  itemSlot?: string | null;
  goldCost?: number | null;
  fields?: Record<string, string> | null;
}

/** A compendium base the homebrew item is built on (utils/homebrewItemBase.ts resolveHomebrewBase). */
export interface ResolvedHomebrewBase {
  row: { id?: string | null; internalId: string; name: string; magicItemType?: string | null };
  detail: Record<string, any>;
}

const str = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');

function stripUndefined<T extends Record<string, unknown>>(o: T): T {
  return Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as T;
}

/** The compendium base an editor-made homebrew item names in its Weapon Base field — null for a template ("Applies
 *  as an enchantment") or an item that stands on its own. */
export function homebrewOwnBaseName(fields: Record<string, string> | null | undefined): string | null {
  const f = fields ?? {};
  if (str(f['Template']) === 'true') return null;
  return str(f['Weapon Base']) || null;
}

/** The enchantment record a homebrew magic item attaches as — the record the Gear step's Enchant writes for a
 *  homebrew template (EquipmentStep.vue applyEnchant): its enhancement (either spelling), price and property text. */
export function homebrewEnchantmentRecord(entry: HomebrewItemSource, opts: { acquiredFree?: boolean } = {}): Record<string, unknown> {
  const f = entry.fields ?? {};
  const id = String(entry.internalId ?? entry.id ?? '');
  const enhancement = homebrewEnhancement(f);
  const property = str(f['Property']) || str(f['Properties']) || undefined;
  const fx = buildPropertyEffects(property, { enhancement });
  return stripUndefined({
    id: String(entry.id ?? id),
    internalId: id,
    name: entry.name,
    enhancement,
    goldCost: entry.goldCost ?? undefined,
    acquiredFree: opts.acquiredFree || undefined,
    ...(fx.length ? { propertyEffects: fx } : {}),
  });
}

/**
 * The inventory row (no slot — the caller places it). An item built on a compendium base (`base`) is that base with
 * the homebrew item attached as its enchantment, exactly as the Gear step's Buy composes it; anything else is the
 * homebrew item itself, with the numbers its own fields give (a .part's mundane weapon keeps its dice group,
 * category, weapon properties and hands).
 */
export function homebrewInventoryRow(
  entry: HomebrewItemSource,
  base?: ResolvedHomebrewBase | null,
  opts: { acquiredFree?: boolean } = {},
): Record<string, unknown> & { id: string; internalId: string; name: string } {
  const id = String(entry.internalId ?? entry.id ?? '');
  if (base) {
    const d = base.detail ?? {};
    const baseFx = buildPropertyEffects(d.property, { rawRules: d.rawRules, enhancement: d.enhancement });
    return stripUndefined({
      id: String(base.row.id ?? base.row.internalId),
      internalId: base.row.internalId,
      name: base.row.name,
      magicItemType: base.row.magicItemType || undefined,
      weaponCategory: d.weaponCategory ?? undefined,
      weaponGroup: d.weaponGroup ?? undefined,
      weaponProperties: d.weaponProperties ?? undefined,
      handsRequired: d.handsRequired ?? undefined,
      armorType: d.armorType ?? undefined,
      armorCategory: d.armorCategory ?? undefined,
      armorBonus: d.armorBonus ?? undefined,
      shieldBonus: d.shieldBonus ?? undefined,
      checkPenalty: d.checkPenalty ?? undefined,
      speedPenalty: d.speedPenalty ?? undefined,
      implementGroup: d.implementGroup ?? undefined,
      rawRules: d.rawRules ?? undefined,
      isDoubleWeapon: d.isDoubleWeapon ?? undefined,
      acquiredFree: opts.acquiredFree || undefined,
      ...(baseFx.length ? { propertyEffects: baseFx } : {}),
      enchantment: homebrewEnchantmentRecord(entry, opts),
    }) as Record<string, unknown> & { id: string; internalId: string; name: string };
  }
  const like = { category: 'item', magicItemType: entry.magicItemType ?? null, fields: entry.fields ?? null };
  const detail = homebrewItemDetail(like);
  const fx = buildPropertyEffects(detail.property as string | undefined, { enhancement: detail.enhancement as number | undefined });
  const mundane = !!homebrewMundaneWeapon(like) || !!homebrewMundaneArmor(like);
  return stripUndefined({
    id: String(entry.id ?? id),
    internalId: id,
    name: entry.name,
    // A mundane weapon or armor carries no magic item type (utils/homebrewWeapon.ts homebrewWeaponListColumns) — a pack
    // imported before 0.8.349 still holds the importer's made-up "Weapon" there.
    magicItemType: mundane ? undefined : (entry.magicItemType || undefined),
    ...(entry.itemSlot ? { itemSlot: entry.itemSlot } : {}),
    weaponCategory: detail.weaponCategory,
    ...(detail.countsAsWeapon ? { countsAsWeapon: detail.countsAsWeapon } : {}),
    weaponGroup: detail.weaponGroup,
    weaponProperties: detail.weaponProperties,
    handsRequired: detail.handsRequired,
    armorType: detail.armorType,
    armorCategory: detail.armorCategory,
    armorBonus: detail.armorBonus,
    shieldBonus: detail.shieldBonus,
    checkPenalty: detail.checkPenalty,
    speedPenalty: detail.speedPenalty,
    enhancement: detail.enhancement,
    goldCost: entry.goldCost ?? undefined,
    acquiredFree: opts.acquiredFree || undefined,
    ...(fx.length ? { propertyEffects: fx } : {}),
  }) as Record<string, unknown> & { id: string; internalId: string; name: string };
}

/** The slot-inference input for a homebrew row: a mundane weapon / armor reads as the official row's category. */
export function homebrewSlotHint(entry: HomebrewItemSource, base?: ResolvedHomebrewBase | null): {
  magicItemType?: string | null; itemSlot?: string | null; category?: string | null; armorType?: string | null; weaponGroup?: string | null;
} {
  if (base) {
    return {
      magicItemType: base.row.magicItemType ?? null,
      itemSlot: base.detail?.itemSlot ?? null,
      category: (base.row as { category?: string | null }).category ?? (base.detail?.armorBonus || base.detail?.shieldBonus ? 'armor' : base.detail?.weaponGroup ? 'weapon' : null),
      armorType: base.detail?.armorType ?? null,
      weaponGroup: base.detail?.weaponGroup ?? null,
    };
  }
  const like = { category: 'item', magicItemType: entry.magicItemType ?? null, fields: entry.fields ?? null };
  const detail = homebrewItemDetail(like);
  const mundane = homebrewMundaneWeapon(like) ?? homebrewMundaneArmor(like);
  const type = mundane ? '' : str(entry.magicItemType);
  return {
    magicItemType: type || null,
    itemSlot: entry.itemSlot ?? null,
    category: mundane ?? (entry.category === 'weapon' || entry.category === 'armor' ? entry.category : null),
    armorType: (detail.armorType as string | undefined) ?? null,
    weaponGroup: (detail.weaponGroup as string | undefined) ?? null,
  };
}
