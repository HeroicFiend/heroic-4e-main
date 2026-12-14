/**
 * Shared equipment-slot inference + slot constants.
 *
 * Plain TS (no Vue dependencies) so it can be imported from both Vue
 * composables (useEquipmentSlots) and the Pinia store (builder-v3). Three
 * call sites previously inlined this logic with subtle drift between them;
 * the only correct version lives here now.
 *
 * Why the shield check must come FIRST:
 *   In the 4e cb_xml import every shield is stored with category='armor'
 *   and (for magic shields) magicItemType='Armor' too. The unambiguous
 *   discriminator the server returns is `armorType='Shield'` — every
 *   armor sub-filter that says "Shield" is a shield. If we checked the
 *   armor branch first, EVERY shield would be routed to ctx.equipment.armor
 *   (the original bug: buying a shield kicks plate off the character).
 */

/** Implement types that should equip to the implement slot. */
export const IMPLEMENT_TYPES = new Set([
  'implement', 'orb', 'wand', 'tome', 'holy symbol', 'staff', 'rod',
  'ki focus', 'totem', 'symbol',
]);

// ── held vs worn implements (PH p.55-56; RC "Implements") ─────────────────
//
// A wand, orb, rod, staff, tome or totem is HELD: using it costs a hand, so a
// character whose hands are already full can't channel a power through it
// until one comes free. A holy symbol is WORN and a ki focus is carried or
// worn, so neither asks for a hand at all. The builder never policed this
// (tracker JNagvOPMcyKNtbqFJJdR) — and still doesn't refuse
// anything: the Gear step only says so.

/** Implement types that occupy a hand while in use. */
export const HELD_IMPLEMENT_TYPES = new Set(['wand', 'orb', 'rod', 'staff', 'tome', 'totem']);

/** Implement types that need no hand — worn or carried. */
export const WORN_IMPLEMENT_TYPES = new Set(['holy symbol', 'symbol', 'ki focus']);

/** Worn types are matched FIRST, so "Magic Holy Symbol" never reads as a
 *  bare "symbol" of some other kind, and a ki focus never as a weapon. */
const IMPLEMENT_NAME_PATTERNS: Array<[string, RegExp]> = [
  ['holy symbol', /\bholy symbol\b/],
  ['ki focus', /\bki focus(es)?\b/],
  ['symbol', /\bsymbol\b/],
  ['totem', /\btotem\b/],
  ['staff', /\bstaff\b/],
  ['wand', /\bwand\b/],
  ['orb', /\borb\b/],
  ['rod', /\brod\b/],
  ['tome', /\btome\b/],
];

/** The fields an equipped row can carry its implement type in. Magic rows
 *  file it in `magicItemType` ("Wand"), superior implements in their Group
 *  ("Staff", "Ki Focus"), weapliments in `_ImplementEquiv`; the mundane gear
 *  rows ("Wand Implement", "Holy Symbol", "Totem") carry it nowhere but the
 *  name, which is why the name is the last resort rather than the first. */
export interface ImplementTypeInput {
  name?: string | null;
  magicItemType?: string | null;
  implementGroup?: string | null;
  implementType?: string | null;
  implementEquiv?: string | null;
  weaponGroup?: string | null;
}

/** Which implement type this row is, lowercased, or null when it reads as no
 *  implement at all (a plain weapon, a suit of armor, a wondrous item). */
export function implementTypeOf(item: ImplementTypeInput | null | undefined): string | null {
  if (!item) return null;
  const declared = [
    item.magicItemType, item.implementGroup, item.implementType,
    ...String(item.implementEquiv ?? '').split(','),
    item.weaponGroup,
  ];
  for (const raw of declared) {
    const t = String(raw ?? '').trim().toLowerCase();
    if (!t) continue;
    if (WORN_IMPLEMENT_TYPES.has(t) || HELD_IMPLEMENT_TYPES.has(t)) return t;
  }
  const name = String(item.name ?? '').toLowerCase();
  if (name) for (const [type, re] of IMPLEMENT_NAME_PATTERNS) if (re.test(name)) return type;
  return null;
}

/** The held implement type this row is ("wand"), or null when it is worn,
 *  or not an implement the rules put in a hand. */
export function heldImplementType(item: ImplementTypeInput | null | undefined): string | null {
  const type = implementTypeOf(item);
  return type && HELD_IMPLEMENT_TYPES.has(type) ? type : null;
}

/** What the wielded rows do to the character's two hands. `mainTakesBothHands`
 *  is the caller's `occupiesBothHands(size, mainHand) || isDoubleWeapon` — the
 *  size and versatile-grip reading already lives in shared/rules/smallWielder,
 *  and this module stays free of it. */
export interface HandOccupancy {
  mainHand?: { name?: string | null } | null;
  offHand?: { name?: string | null } | null;
  shield?: { name?: string | null } | null;
  mainTakesBothHands?: boolean;
}

/**
 * The sentence to show under the implement slot when a HELD implement sits
 * there with both hands already full, or null when there is nothing to say.
 *
 * Never a refusal (owner's call on tracker JNagvOPMcyKNtbqFJJdR): the item
 * stays equipped and every bonus it carries still counts. The note only tells
 * the player what the table would — the hand has to come free before the
 * implement can channel a power.
 */
export function heldImplementHandNote(
  implement: ImplementTypeInput | null | undefined,
  hands: HandOccupancy,
): string | null {
  const type = heldImplementType(implement);
  if (!type) return null;
  const name = (x: { name?: string | null } | null | undefined) => (x?.name ? String(x.name) : null);
  if (hands.mainTakesBothHands && hands.mainHand) {
    return `A ${type} is held: you'll need a free hand to use it in combat — ${name(hands.mainHand) ?? 'your weapon'} takes both hands. Swap or stow it first.`;
  }
  const filled = [hands.mainHand, hands.offHand, hands.shield].filter(Boolean).map(name);
  if (filled.length < 2) return null;
  return `A ${type} is held: you'll need a free hand to use it in combat — ${filled[0]} and ${filled[1]} fill both hands. Swap or stow one first.`;
}

/** Display labels for equipment slots. */
export const SLOT_LABELS: Record<string, string> = {
  armor: 'Armor', shield: 'Shield', mainHand: 'Main Hand', offHand: 'Off Hand',
  implement: 'Implement', 'ki focus': 'Ki Focus', neck: 'Neck', head: 'Head',
  arms: 'Arms', hands: 'Hands', waist: 'Waist', feet: 'Feet', ring: 'Ring', ring2: 'Ring 2',
  tattoo: 'Tattoo', ammo: 'Ammunition', wondrous: 'Wondrous Items',
};

/** Display label for ANY slot id, including the dynamic embedded-component
 *  slots ('embedded1' → "Embedded (Arm 1)") — shared by builder, sheets,
 *  and the VTT inventory so raw slot ids never leak into UI. */
export function displaySlotLabel(slot: string | undefined | null): string {
  if (!slot) return '';
  const m = slot.match(/^embedded(\d+)$/);
  if (m) return `Embedded (Arm ${m[1]})`;
  return SLOT_LABELS[slot] || slot;
}

/**
 * Minimum item shape inferEquipmentSlot needs. Accepts both the picker's
 * EquipmentItem and the raw `entry` payload from a compendium fetch.
 */
export interface SlotInferInput {
  magicItemType?: string | null;
  itemSlot?: string | null;
  category?: string | null;
  /** Server-returned armor sub-type. 'Shield' for shields, 'Plate' / 'Leather' / etc. for armor. */
  armorType?: string | null;
  /** Stored-row hint: presence of a weapon group marks a weapon even when
   *  magicItemType/category are absent (mundane weapons in the build list). */
  weaponGroup?: string | null;
}

/**
 * Determine which equipment slot an item should go into. Returns undefined
 * if no slot can be inferred (e.g., consumables, mounts, wondrous items
 * without an itemSlot hint).
 */
export function inferEquipmentSlot(item: SlotInferInput): string | undefined {
  // "Arms Slot Item" / "Head Slot Item" (stored build rows keep the long
  // form) infer the same as the bare "Arms" / "Head".
  const type = (item.magicItemType || '').toLowerCase().replace(/\s+slot item$/, '');
  const slot = (item.itemSlot || '').toLowerCase();
  const cat = (item.category || '').toLowerCase();
  const armorType = (item.armorType || '').toLowerCase();

  if (type === 'tattoo' || slot === 'tattoo') return 'tattoo';

  // SHIELD FIRST — shields have category='armor' and (for magic shields)
  // magicItemType='Armor', so any armor branch above this one would claim
  // them. armorType='Shield' is the authoritative discriminator.
  if (
    type === 'shield' ||
    armorType === 'shield' ||
    slot === 'off-hand shield' ||
    slot.includes('shield')
  ) return 'shield';

  if (type === 'armor' || slot === 'body' || cat === 'armor' || (!type && !cat && armorType)) return 'armor';

  // Implement CATEGORIES route before the weaponGroup hint — a superior
  // implement staff carries weaponGroup 'Staff' and would otherwise land in
  // main hand, where its wield properties used to go dark.
  if (cat === 'implement' || cat === 'superior-implement') return 'implement';

  if (type === 'weapon' || cat === 'weapon' || (!type && !cat && item.weaponGroup)) return 'mainHand';
  // Magic ammunition gets a dedicated slot: its enhancement bonus replaces a
  // projectile weapon's in the attack math, so "equipped" is meaningful.
  if (type === 'ammunition') return 'ammo';
  if (IMPLEMENT_TYPES.has(type)) return 'implement';
  if (slot === 'off-hand') return 'implement';
  if (type === 'neck' || slot === 'neck') return 'neck';
  if (type === 'head' || slot === 'head') return 'head';
  if (type === 'arms' || slot === 'arms') return 'arms';
  if (type === 'hands' || slot === 'hands') return 'hands';
  if (type === 'waist' || slot === 'waist') return 'waist';
  if (type === 'feet' || slot === 'feet') return 'feet';
  if (type === 'ring' || slot === 'ring') return 'ring';
  return undefined;
}

/** The stored-row shape enchantTemplateTypeFor reads: the slot it sits in, or (carried) the fields that say
 *  what it is. */
export interface EnchantTargetInput extends SlotInferInput {
  name?: string | null;
  equippedSlot?: string | null;
  internalId?: string | null;
  implementType?: string | null;
  implementEquiv?: string | null;
  implementGroup?: string | null;
}

// ── Superior implements (PHB3) ────────────────────────────────────────────
//
// A superior implement is a MUNDANE implement with one extra property
// (Accurate: +1 attack). It is bought and enchanted exactly like a plain orb
// — "Accurate orb" + "Orb of Resilient Tenacity +1" is one item, not two.
//
// 0.8.308 (m6rai8zCpEpFujka8QYR). The browse ROW carries
// category='superior-implement'; the SAVED row does not — StoredEquipItem has
// no category field at all, and characters saved before today never will. What
// every row does carry, saved or not, is the internal id
// ("ID_FMP_SUPERIOR_IMPLEMENT_100"), which is the discriminator the power math
// has used since 0.8.290. Both are read here so one answer serves the picker,
// the saved sheet and the proficiency check.

/** Is this row a superior implement? */
export function isSuperiorImplement(item: EnchantTargetInput | null | undefined): boolean {
  if (!item) return false;
  return (item.category ?? '').toLowerCase() === 'superior-implement'
    || (item.internalId ?? '').includes('SUPERIOR_IMPLEMENT');
}

/**
 * The implement type a superior implement is, lowercased ('orb', 'ki focus'),
 * or null when it is not a superior implement or is a weapon-shaped one.
 *
 * 31 of the 39 rows file the type in `Group` (which reaches the saved row as
 * `weaponGroup`: "Orb", "Staff", "Holy Symbol"); the ki focuses file it in
 * `Item Slot` instead. The eight weapon-shaped ones ("Accurate dagger", Group
 * "Light Blade") are NOT implement types — they are daggers, and they take
 * weapon enchantments.
 */
export function superiorImplementGroup(item: EnchantTargetInput | null | undefined): string | null {
  if (!isSuperiorImplement(item)) return null;
  // `itemSlot` first for the ki focuses, which file their type nowhere else; then the declared fields and
  // the name, through the same reading every other implement surface uses.
  const slot = String(item?.itemSlot ?? '').trim().toLowerCase();
  if (slot && IMPLEMENT_TYPES.has(slot) && slot !== 'implement') return slot;
  return implementTypeOf(item as ImplementTypeInput);
}

/**
 * Which magic template kind an item takes when enchanted: 'Shield', 'Armor', 'Implement', or 'Weapon'.
 * The slot it is equipped in decides when there is one; a CARRIED item has none, so the same inference
 * the equip flow uses decides instead — 0.8.304 (gg6tjZQYEbSr2qpieWKQ): an inventory
 * armor piece was read as a weapon and offered no enchantment at all.
 *
 * 'Shield' is its own kind (qKv0ZDy4lywYqCLymIMx): 0.8.304 folded shields in with armor, so
 * enchanting a light shield listed Magic Armor +1 and the rest of the armor templates — none of which a
 * shield can take. A magic shield is an ARMS SLOT ITEM in the data, not an Armor template.
 *
 * A SUPERIOR implement answers by its own group before the slot is read (0.8.308, 
 * m6rai8zCpEpFujka8QYR): a saved Accurate orb carries weaponGroup "Orb" and no category, so
 * inferEquipmentSlot read it as a weapon and a carried one was offered Magic Weapon +1 and no orb
 * enchantment at all. The weapon-shaped ones ("Accurate dagger", Group "Light Blade") still answer
 * 'Weapon' — a dagger takes weapon templates wherever it sits.
 */
export function enchantTemplateTypeFor(item: EnchantTargetInput | null | undefined): 'Armor' | 'Implement' | 'Shield' | 'Weapon' {
  const slot = item?.equippedSlot || inferEquipmentSlot(item ?? {}) || '';
  if (slot === 'shield') return 'Shield';
  if (slot === 'armor') return 'Armor';
  if (isSuperiorImplement(item)) return superiorImplementGroup(item) ? 'Implement' : 'Weapon';
  if (slot === 'implement') return 'Implement';
  // A second implement rides in the off hand (Dual Implement Spellcaster,
  // superior symbols with Item Slot "Off-hand") — still an implement.
  if (item?.category === 'superior-implement' || item?.implementType || item?.implementGroup) return 'Implement';
  if ((slot === 'offHand' || slot === 'mainHand') && !item?.weaponGroup && inferEquipmentSlot(item ?? {}) === 'implement') return 'Implement';
  return 'Weapon';
}
