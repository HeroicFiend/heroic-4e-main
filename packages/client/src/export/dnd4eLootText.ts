/**
 * 0.8.351 (E-EXPORT2, owed list item 37): the `<specific>` rows inside a LootTally item, written the way the
 * Character Builder's own saves write them. The 0.8.349 export wrote the item's compendium fields in the order the
 * API hands them over (Postgres jsonb key order: shortest name first), with every line break turned into a space,
 * and under our names for two fields ("Rarity", "type"). The builder's saves (tests/parity/files: Hunter_1, Dwrf_Axe,
 * ShadarKai_Wizard6, Frakk30, Fighter_Assassin_21, kaeltor12 — 1,838 rows) write:
 *
 *   - the card first ("Full Text" on weapons, armour, gear and superior implements; "Flavor" on magic items and
 *     rituals), then the element's own field order — one order per item type, read off those saves (ORDER below);
 *   - the Full Text with its own line breaks kept as the carriage returns the compendium holds ("Longsword\rMilitary one-handed
 *     melee weapon\rCost: 15 gp…"), byte for byte — the 0.8.349 export turned each into a space;
 *   - "_Rarity" and "Type" where our fields say "Rarity" and "type".
 *
 * Nothing here is invented: a field the compendium has no value for is not written (the builder writes those as an
 * empty `<specific name="Range" />`; an absent row reads the same to it), and a field the builder's saves never carry
 * goes after the known ones, A–Z. The loaded builder reads an item by its internal-id; these rows are what viewers
 * (iPlay4e, Fantasy Grounds via sieferpython) show. tests/unit/export-dnd4e-loot-golden-1105.test.ts holds the rows
 * against the six saves.
 */

/** The field order the builder's saves use, per loot element type. */
const ORDER: Record<string, readonly string[]> = {
  Weapon: ['_SupportsID', 'Full Text', 'Weight', 'Gold', 'Range', 'Damage', 'Proficiency Bonus', '_Primary End',
    'Weapon Category', 'Hands Required', 'Item Slot', 'Group', 'Properties', 'Size'],
  Armor: ['Full Text', 'Weight', 'Armor Bonus', 'Shield Bonus', 'Minimum Enhancement Bonus', 'Check', 'Speed', 'Gold',
    'Special', 'Armor Type', 'Item Slot', 'Armor Category'],
  Gear: ['Full Text', 'Weight', 'Gold', 'Silver', 'Copper', 'Category', '_RelatedElement', 'count', 'Item Slot'],
  // Two families in the saves (the PHB-era cards and the later item sets); the first, which most items follow.
  'Magic Item': ['Flavor', 'Level', 'Gold', 'Magic Item Type', 'Tier', 'Consumable', 'Item Slot', '_Item_Set_ID',
    'Critical', '_Rarity', '_Bonus', '_Enhancement', '_AssociatedMonsters', 'Armor', 'Weapon', 'Implement',
    'Ammunition', 'Requirement', 'Prerequisite', 'Special', '_MagicItemTemplate', 'Property', 'Power', 'Enhancement',
    'Granted Powers'],
  Ritual: ['Flavor', 'Category', 'Key Skill', 'Component Cost', 'Duration', 'Level', 'Time', 'Market Price',
    'Prerequisite', 'Type'],
  'Superior Implement': ['Full Text', 'Weight', 'Gold', 'WeaponEquiv', 'Properties', 'Group', '_DamageType', 'Item Slot'],
};

/** Our field name → the builder's. */
const RENAME: Record<string, string> = { Rarity: '_Rarity', type: 'Type' };

/** A field's value as the builder writes it: the Full Text with its line breaks as carriage returns (the
 *  compendium's own form), everything else with its whitespace collapsed. */
export function lootSpecificValue(name: string, value: string): string {
  if (name === 'Full Text') return value.replace(/\r\n|\n/g, '\r').trim();
  return value.replace(/\s+/g, ' ').trim();
}

/** A magic item with a Critical line (a weapon or implement) carries its Item Slot late, after the rarity block
 *  ("…Critical|_Rarity|_Bonus|_Enhancement|_AssociatedMonsters|Item Slot|Implement…" — Staff of Missile Mastery in
 *  ShadarKai_Wizard6.dnd4e); every other magic item right after its type ("…Magic Item Type|Item Slot|_Rarity…"). */
const MAGIC_LATE_SLOT = ['Flavor', 'Level', 'Gold', 'Magic Item Type', 'Tier', 'Consumable', '_Item_Set_ID',
  'Critical', '_Rarity', '_Bonus', '_Enhancement', '_AssociatedMonsters', 'Item Slot', 'Armor', 'Weapon', 'Implement',
  'Ammunition', 'Requirement', 'Prerequisite', 'Special', '_MagicItemTemplate', 'Property', 'Power', 'Enhancement',
  'Granted Powers'];

/**
 * 0.8.353 (E-EXPORT3, the 27 items E-EXPORT2 left): the rule behind the two magic-item orders. The builder writes an
 * element's `<specific>` rows in the order that element lists them in the rules data it loaded — it copies the element,
 * it does not sort. Two generations of that data are in the saves, and the same item comes out in both orders:
 * Badge of the Berserker is "…Item Slot|_Rarity|_Bonus|_Enhancement|_AssociatedMonsters|_MagicItemTemplate|Property|
 * Enhancement" in Fighter_Assassin_21.dnd4e and "…Item Slot|…|Power|_Rarity|_Monster|Enhancement|Granted Powers|
 * Property" in Frakk30.dnd4e. So nothing in the item (or in our compendium, which holds one copy of it) picks the order;
 * the data generation does:
 *
 *   - '2010' (the 2010–11 DDI data: ShadarKai_Wizard6, Fighter_Assassin_21, kaeltor12): the order above (ORDER and
 *     MAGIC_LATE_SLOT), with the underscore fields our compendium never held (_Bonus, _Enhancement,
 *     _AssociatedMonsters, _MagicItemTemplate, _Tags, InternalOnly);
 *   - 'final' (the last data CBLoader merges — %APPDATA%\CBLoader\Cache\combined.dnd40.merged.xml on the maintainer's machine,
 *     where 10,330 magic items follow one template with optional tails, and Frakk30.dnd4e, all 26 of its items): FINAL
 *     below. It is what the builder anyone loads our file into today writes when it saves the character again, so it
 *     is the export's default.
 *
 * Within an order the builder also splits a Property field into one row per line (the final data carries 631 magic
 * items with repeated Property rows and keeps Power as one row with its line breaks: Jarlaxle's Eye Patch has four
 * Property rows in Frakk30.dnd4e, our compendium joins them with line breaks).
 */
export type LootDataGeneration = 'final' | '2010';

const FINAL_MAGIC = ['Flavor', 'Level', 'Gold', 'Magic Item Type', 'Tier', '_Item_Set_ID', 'Armor', 'Weapon', 'Item Slot',
  'Requirement', 'Prerequisite', 'Critical', 'Special', 'Power', '_Rarity', '_Monster', 'Enhancement', 'Granted Powers',
  'Rarity', 'Property', 'Offhand Implement Bonus', '_DisplayPowers', '_ImplementForClass', '_ImplementEquiv',
  '_ImplementForPower', '_SupportsID'];

/** The `<specific>` rows of one LootTally item: [name, value] in the builder's order for its type. */
export function lootSpecificRows(type: string, fields: Readonly<Record<string, unknown>> | null | undefined,
  generation: LootDataGeneration = 'final'): Array<[string, string]> {
  const rows: Array<[string, string]> = [];
  const seen = new Set<string>();
  for (const [k, v] of Object.entries(fields ?? {})) {
    if (typeof v !== 'string' || !v.trim()) continue;
    const name = RENAME[k] ?? k;
    if (seen.has(name)) continue;
    seen.add(name);
    // A Property of several lines is several rows, each its own line (see above).
    const parts = name === 'Property' && type === 'Magic Item' ? v.split(/\r\n|\r|\n/) : [v];
    for (const part of parts) {
      const value = lootSpecificValue(name, part);
      if (value) rows.push([name, value]);
    }
  }
  const order = type === 'Magic Item'
    ? (generation === 'final' ? FINAL_MAGIC : seen.has('Critical') ? MAGIC_LATE_SLOT : ORDER[type])
    : ORDER[type] ?? [];
  const rank = (n: string) => { const i = order.indexOf(n); return i < 0 ? order.length : i; };
  return rows.map((r, i) => ({ r, i })).sort((a, b) => rank(a.r[0]) - rank(b.r[0])
    || (rank(a.r[0]) === order.length ? a.r[0].localeCompare(b.r[0]) : 0) || a.i - b.i).map(({ r }) => r);
}
