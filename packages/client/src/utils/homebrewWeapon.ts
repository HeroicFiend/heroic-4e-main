/**
 * Homebrew gear read the way the compendium's own gear is read.
 *
 * 0.8.349 (p3tmNC7vh9SnjbH2VKCO — "Custom Base Weapon Missing from Picker"): a .part file's
 * `type="Weapon"` RulesElement (a user's custom longbow, here Quillwood Longbow: Damage 1d10, Range 20/40, Group Bow, Properties
 * "Load Free, Small") is a MUNDANE weapon — the kind a magic weapon template goes on. The importer filed it as
 * homebrew category "item" with a made-up Magic Item Type "Weapon", and the base-weapon picker drops every row
 * with a Magic Item Type, while the Weapon filter only knew official category "weapon" — so it passed neither.
 *
 * The test here is the file's own fields, never a name list: a homebrew item with weapon dice and a weapon group,
 * no Magic Item Type of its own in the file, no enhancement, not an editor template and not built on a base is a
 * mundane weapon, listed and equipped as one. Packs imported before 0.8.349 (which carry the made-up type and no
 * `Element Type`) are read by the same test, so nothing has to be re-imported.
 */

export interface HomebrewItemLike {
  category?: string | null;
  magicItemType?: string | null;
  fields?: Record<string, string> | null;
}

const str = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');

/** The weapon group, under either spelling: CBLoader's `Group`, the editor's `Weapon Group`. */
export function homebrewWeaponGroup(fields: Record<string, string> | null | undefined): string | undefined {
  const f = fields ?? {};
  return str(f['Weapon Group']) || str(f['Group']) || undefined;
}

/** The enhancement bonus, under either spelling: the editor's `Enhancement Bonus` ("2") or CBLoader's prose
 *  `Enhancement` ("+2 attack rolls and damage rolls"). Undefined when neither names a number. */
export function homebrewEnhancement(fields: Record<string, string> | null | undefined): number | undefined {
  const f = fields ?? {};
  const typed = parseInt(str(f['Enhancement Bonus']), 10);
  if (Number.isFinite(typed)) return typed;
  const prose = /^\+?\s*(\d+)\b/.exec(str(f['Enhancement']));
  return prose ? parseInt(prose[1], 10) : undefined;
}

/** 'weapon' when this homebrew entry is a mundane base weapon (see the file comment), else null. */
export function homebrewMundaneWeapon(entry: HomebrewItemLike | null | undefined): 'weapon' | null {
  if (!entry || entry.category !== 'item') return null;
  const f = entry.fields ?? {};
  // The file (or the editor) named a magic item type: a magic item, whatever else it carries.
  if (str(f['Magic Item Type'])) return null;
  // An editor template, or an item built ON a base, is magic gear of its own.
  if (str(f['Template']) === 'true' || str(f['Weapon Base'])) return null;
  if (homebrewEnhancement(f) !== undefined) return null;
  const elementType = str(f['Element Type']).toLowerCase();
  const type = str(entry.magicItemType).toLowerCase();
  // Imported since 0.8.349: the element type is kept. Before: the importer's made-up "Weapon" type, or none.
  if (elementType ? elementType !== 'weapon' : (type !== '' && type !== 'weapon')) return null;
  return str(f['Damage']) && homebrewWeaponGroup(f) ? 'weapon' : null;
}

/**
 * 'armor' when this homebrew entry is a plain base ARMOR (or shield) — 0.8.351 (B-HBW2, the 0.8.349 owed item): a .part
 * `type="Armor"` element with an Armor Type and an Armor or Shield Bonus, the shape the compendium's own Leather Armor
 * and Light Shield have, with no Magic Item Type of its own in the file, no enhancement, not a template and not built on
 * a base. Packs imported before 0.8.351 carry the importer's made-up "Armor" type and no element type; the same test
 * reads them. An editor-made magic armor has no Armor Type field, so it stays a magic item.
 */
export function homebrewMundaneArmor(entry: HomebrewItemLike | null | undefined): 'armor' | null {
  if (!entry || entry.category !== 'item') return null;
  const f = entry.fields ?? {};
  if (str(f['Magic Item Type'])) return null;
  if (str(f['Template']) === 'true' || str(f['Weapon Base'])) return null;
  if (homebrewEnhancement(f) !== undefined) return null;
  const elementType = str(f['Element Type']).toLowerCase();
  const type = str(entry.magicItemType).toLowerCase();
  if (elementType ? elementType !== 'armor' : (type !== '' && type !== 'armor')) return null;
  const armorType = str(f['Armor Type']).toLowerCase();
  if (!/^(?:light|heavy|shield)$/.test(armorType)) return null;
  const bonus = parseInt(str(f['Armor Bonus']) || str(f['Shield Bonus']), 10);
  return Number.isFinite(bonus) ? 'armor' : null;
}

/**
 * 0.8.362 (rDFVv6dE): a homebrew magic item that goes ON a base, as every compendium magic weapon / armor /
 * implement does — offered by the Gear step's Enchant picker. Two shapes: an editor template ("Applies as an
 * enchantment"), and a .part magic item whose file names its Magic Item Type (a user's magic bow, here "Stormstring +2":
 * Magic Item Type Weapon, Weapon "Quillwood Longbow"). Only the editor flag was read, so no .part magic weapon was ever offered. An editor
 * item built on its own Weapon Base is an item of its own, never a template.
 */
export function homebrewIsTemplate(entry: HomebrewItemLike | null | undefined): boolean {
  if (!entry) return false;
  const f = entry.fields ?? {};
  if (str(f['Template']) === 'true') return true;
  if (str(f['Weapon Base'])) return false;
  return !!str(f['Magic Item Type']);
}

/** 0.8.362 (rDFVv6dE): the picker merges EVERY homebrew item into each page the server returns, so a search
 *  ("dj") or a level band narrowed the official rows and none of the homebrew ones. The same test, on a homebrew row. */
export function homebrewRowMatches(
  row: { internalId?: string | null; name?: string | null; level?: number | null },
  query: { search?: string | null; minLevel?: number | null; maxLevel?: number | null },
): boolean {
  if (!String(row.internalId ?? '').startsWith('homebrew:')) return true;
  const needle = (query.search ?? '').trim().toLowerCase();
  if (needle && !String(row.name ?? '').toLowerCase().includes(needle)) return false;
  const lv = typeof row.level === 'number' ? row.level : null;
  if (lv != null && query.minLevel && lv < query.minLevel) return false;
  if (lv != null && query.maxLevel && lv > query.maxLevel) return false;
  return true;
}

/** The list-row columns an official mundane weapon carries (`/api/builder/equipment`), for a homebrew one —
 *  what the Weapon filter, the base picker and the proficiency filter read. Empty for anything else.
 *  0.8.351: a plain custom armor gets the official armor row's columns the same way (category 'armor'). */
export function homebrewWeaponListColumns(entry: HomebrewItemLike): Record<string, unknown> {
  if (homebrewMundaneArmor(entry)) {
    const f = entry.fields ?? {};
    return {
      category: 'armor',
      magicItemType: null,
      armorType: str(f['Armor Type']) || null,
      armorCategory: str(f['Armor Category']) || null,
      armorBonus: str(f['Armor Bonus']) || str(f['Shield Bonus']) || null,
    };
  }
  if (!homebrewMundaneWeapon(entry)) return {};
  const f = entry.fields ?? {};
  return {
    category: 'weapon',
    magicItemType: null,
    weaponGroup: homebrewWeaponGroup(f) ?? null,
    weaponCategory: str(f['Weapon Category']) || null,
    damage: str(f['Damage']) || null,
    // 0.8.351 (B-HBW2): the official weapon it is tied to (utils/homebrewWeaponTie.ts), for "Weapon Proficiency (X)".
    ...(str(f['_Counts As Weapon']) ? { countsAsWeapon: str(f['_Counts As Weapon']) } : {}),
  };
}

/** The equipment-details shape for a homebrew item, read off its fields — the numbers the builder stores on the
 *  equipped row. A mundane weapon's `Properties` are its WEAPON properties ("Load Free, Small"); on anything else
 *  `Properties` / `Property` are magic-item property text, as before. */
export function homebrewItemDetail(entry: HomebrewItemLike & { goldCost?: number | null }): Record<string, unknown> {
  const f = entry.fields ?? {};
  const num = (v: unknown) => {
    const n = parseInt(str(v), 10);
    return Number.isFinite(n) ? n : undefined;
  };
  const weapon = !!homebrewMundaneWeapon(entry);
  const armor = !weapon && !!homebrewMundaneArmor(entry);
  return {
    enhancement: homebrewEnhancement(f),
    armorBonus: num(f['Armor Bonus']),
    checkPenalty: num(f['Check']),
    speedPenalty: num(f['Speed']),
    weaponGroup: homebrewWeaponGroup(f),
    handsRequired: str(f['Hands Required']) || undefined,
    goldCost: entry.goldCost ?? undefined,
    ...(weapon ? {
      weaponCategory: str(f['Weapon Category']) || undefined,
      weaponProperties: str(f['Properties']) || undefined,
      proficiencyBonus: num(f['Proficiency Bonus']),
      property: str(f['Property']) || undefined,
      countsAsWeapon: str(f['_Counts As Weapon']) || undefined,
    } : armor ? {
      // 0.8.351 (B-HBW2): a plain custom armor's own numbers, as an official armor's equipment-details row has them.
      armorType: str(f['Armor Type']) || undefined,
      armorCategory: str(f['Armor Category']) || undefined,
      shieldBonus: num(f['Shield Bonus']),
      property: str(f['Property']) || str(f['Properties']) || undefined,
    } : {
      property: str(f['Property']) || str(f['Properties']) || undefined,
    }),
  };
}
