/**
 * Compound magic items and their base.
 *
 * A "compound" magic item is a magic weapon or magic armour row whose printed
 * `Weapon:` / `Armor:` field names what it must be BUILT ON instead of
 * carrying a Group / Armor Bonus of its own ("Aegis Blade +3", whose Weapon
 * field reads "Heavy Blade, Light Blade"). Equipped alone such a row has no weapon group, no
 * proficiency, no armour type and is not implement-eligible — the Swordmage
 * report's missing 5 attack, 3 damage and 6 AC.
 *
 * 0.8.265 shipped `composeRecoveredEquipment` as a REPAIR for characters
 * already saved that way. The same composition now also runs at ADD time
 * (builder-v3 `addEquipmentByEntryId`), where the base is resolved from the
 * retained data rather than typed by the player.
 */

/** Can this picker row sit UNDER a magic template (the base browser)? A plain row only — a magic row is an item of
 *  its own. A mundane homebrew weapon carries no magic item type since 0.8.349 (utils/homebrewWeapon.ts). */
export function isPlainBaseRow(row: { magicItemType?: string | null }): boolean {
  return !row.magicItemType;
}

/** Recovery is deliberately limited to the two verified report pairings. */
export function recoveryBaseName(item: any): string | null {
  if (item.internalId === 'ID_FMP_MAGIC_ITEM_5619') return 'Longsword';
  if (item.internalId === 'ID_FMP_MAGIC_ITEM_5592') return 'Leather Armor';
  return null;
}

export function canRecoverEquipmentBase(item: any, base: any): boolean {
  if (base.magicItemType || base.isHomebrew || item.enchantment) return false;
  return (item.internalId === 'ID_FMP_MAGIC_ITEM_5619' && base.internalId === 'ID_FMP_WEAPON_19')
    || (item.internalId === 'ID_FMP_MAGIC_ITEM_5592' && base.internalId === 'ID_FMP_ARMOR_2');
}

/** A `Weapon:` / `Armor:` field that names no single base item. */
const WILDCARD_BASE = /^(any|all|none|-|—)$/i;

/**
 * Does this row need a base item under it? 'weapon' / 'armor' when the entry
 * is a magic Weapon/Armor template carrying no Group and no Armor/Shield
 * Bonus of its own; null for every self-contained item (orbs, staves, rods,
 * neck/arms slot items, mundane weapons and armour).
 */
export function compoundBaseKind(
  item: { magicItemType?: string | null; fields?: Record<string, string> | null },
  detail?: { weaponGroup?: string | null; armorBonus?: number | null; shieldBonus?: number | null } | null,
): 'weapon' | 'armor' | null {
  const fields = item.fields ?? {};
  const type = String(item.magicItemType ?? fields['Magic Item Type'] ?? '').trim().toLowerCase();
  if (type === 'weapon') return (detail?.weaponGroup ?? fields.Group) ? null : 'weapon';
  if (type === 'armor') {
    const armor = detail?.armorBonus ?? (fields['Armor Bonus'] ? Number(fields['Armor Bonus']) : null);
    const shield = detail?.shieldBonus ?? (fields['Shield Bonus'] ? Number(fields['Shield Bonus']) : null);
    return (armor || shield) ? null : 'armor';
  }
  return null;
}

/**
 * The base-item name(s) this row can be resolved onto without asking the
 * player. The two verified report pairings answer first; otherwise ONE
 * unambiguous name in the printed field ("Mace") qualifies and a group list
 * ("Heavy Blade, Light Blade") or a wildcard ("Any") does not — those need a
 * choice the add path must not make silently.
 */
export function compoundBaseNames(item: any, kind: 'weapon' | 'armor'): string[] {
  const whitelisted = recoveryBaseName(item);
  if (whitelisted) return [whitelisted];
  const field = String((item.fields ?? {})[kind === 'weapon' ? 'Weapon' : 'Armor'] ?? '').trim();
  if (!field) return [];
  const parts = field.split(/[,;]|\bor\b/i).map(s => s.trim()).filter(Boolean);
  if (parts.length !== 1 || WILDCARD_BASE.test(parts[0])) return [];
  return [parts[0]];
}

/** Is `base` a legal mundane base of the right kind for this compound row? */
export function canAttachBase(item: any, base: any, kind: 'weapon' | 'armor'): boolean {
  if (!base || base.magicItemType || base.isHomebrew || item.enchantment) return false;
  return String(base.category ?? '').toLowerCase() === kind;
}

/**
 * Base identity (dice, group, proficiency, armour bonus, hands) with the
 * magic row riding on top as its enchantment — the same composite shape the
 * Equipment step's enchant flow produces for "Longsword + Aegis Blade +3".
 */
export function composeItemOnBase(item: any, base: any, detail: any): any {
  // Omit cleared/absent properties before this object reaches persistence.
  const defined = (value: any): any => Array.isArray(value)
    ? value.map(defined)
    : value && typeof value === 'object'
      ? Object.fromEntries(Object.entries(value).filter(([, v]) => v !== undefined).map(([k, v]) => [k, defined(v)]))
      : value;
  const { magicItemType, enhancement, ...retained } = { ...item, ...detail };
  return defined({
    ...retained,
    id: `${base.id}#recovered-${item.id}`,
    internalId: base.internalId,
    name: base.name,
    equippedSlot: item.equippedSlot,
    goldCost: 0,
    acquiredFree: true,
    propertyEffects: [],
    enchantment: {
      id: item.id.split('#')[0], internalId: item.internalId, name: item.name,
      enhancement: item.enhancement, rawRules: item.rawRules,
      propertyEffects: item.propertyEffects,
      goldCost: item.goldCost, acquiredFree: item.acquiredFree,
    },
  });
}

/** Restore a lost base type while retaining the owned enchantment and its cost. */
export function composeRecoveredEquipment(item: any, base: any, detail: any): any {
  if (!canRecoverEquipmentBase(item, base)) throw new Error('Unsupported enchantment/base pairing');
  return composeItemOnBase(item, base, detail);
}

/**
 * Fields that say what an item IS — its identity, the base's statblock and
 * the template's own composition. When an unbased template row is moved onto
 * a base picked for it (the builder's Base… button), these come from the new
 * base row and the re-applied enchantment. Everything else on the template row
 * is the player's own state and is carried across: the dragonshard augment,
 * the stack size, the attack-implement mark, and any field added later.
 */
const ITEM_KIND_FIELDS = new Set([
  'id', 'internalId', 'name', 'equippedSlot', 'compatibilityBase', 'weaponCategory',
  'weaponGroup', 'weaponProperties', 'handsRequired', 'armorType', 'armorCategory',
  'armorBonus', 'shieldBonus', 'checkPenalty', 'speedPenalty', 'enhancement',
  'implementGroup', 'implementEquiv', 'magicItemType', 'goldCost', 'acquiredFree',
  'alternateSlot', 'versatileMode', 'equipmentMode', 'rawRules', 'isDoubleWeapon',
  'doubleSecondary', 'propertyEffects', 'enchantment', 'level', 'rarity', 'category',
]);

/** The base row after an owned template row moved onto it: the base's
 *  identity, the template row's player state, the slot the template held,
 *  and its manual bonuses (parsed ones are rebuilt from the template). */
export function carryTemplateRowOntoBase(base: any, templateRow: any): any {
  const out: any = { ...base };
  for (const [k, v] of Object.entries(templateRow ?? {})) {
    if (ITEM_KIND_FIELDS.has(k) || v === undefined) continue;
    out[k] = v;
  }
  if (templateRow?.equippedSlot) out.equippedSlot = templateRow.equippedSlot;
  const manual = (templateRow?.propertyEffects ?? []).filter((e: any) => e?.origin === 'manual');
  if (manual.length) {
    const ids = new Set(manual.map((e: any) => e.id));
    out.propertyEffects = [...(base.propertyEffects ?? []).filter((e: any) => !ids.has(e.id)), ...manual];
  }
  return out;
}

/** Base… on a CARRIED template row (the Gear section): the moved base row
 *  (`moved`, already carrying the template row's state) stays in the pack,
 *  and every row that was there before the pick keeps the slot it had —
 *  buying a two-handed or double base weapon for an item in the pack must
 *  not take the shield or the off-hand weapon out of the hand. `before` is
 *  the list as it was before the pick. No `equippedSlot: undefined` keys are
 *  written (the field is dropped instead). */
export function settleCarriedBase(list: any[], before: any[], addedId: string, moved: any): any[] {
  const slotBefore = new Map(before.map(e => [e.id, e.equippedSlot]));
  const { equippedSlot: _dropped, ...carried } = moved ?? {};
  return list.map(e => {
    if (e.id === addedId) return carried;
    if (!slotBefore.has(e.id)) return e;
    const was = slotBefore.get(e.id);
    if (was === e.equippedSlot) return e;
    const { equippedSlot: _now, ...rest } = e;
    return was ? { ...rest, equippedSlot: was } : rest;
  });
}
