/**
 * 0.8.353 (lane T-FIGHTER15 — a user's nUlO4Gq0y0VjDzRh2DAT, "My gear shows just a plain Glaive and plain Plate Armor, not
 * showing that they are magic"). The table's Gear tab (CharacterDrawer) printed the saved row's BASE name; the enchantment the
 * builder attached to it ("Magic Weapon +4" on the Glaive, "Battleforged Armor +3" on the Plate Armor) rides the row as
 * `enchantment` and was never shown. The numbers were never plain — the seat reads the enchantment (`WeaponInfo.enhancement`,
 * `enchantmentName`; the stamped AC) — only the label was. The label is the builder's composed name (utils/itemName.ts), and
 * the row's title says which enchantment it carries.
 */
import { composeItemDisplayName } from './itemName.js';

export interface GearLabelRow { name: string; enchantment?: { name?: string } | null }

/** The name the Gear tab prints for a saved equipment row: "Magic Glaive +4", "Battleforged Plate Armor +3". */
export function gearRowLabel(row: GearLabelRow): string {
  return composeItemDisplayName(row.name, row.enchantment?.name ?? null);
}

/** The row's tooltip: the base item and the enchantment on it, when there is one. */
export function gearRowTitle(row: GearLabelRow): string {
  const ench = (row.enchantment?.name ?? '').trim();
  return ench ? `${row.name} with ${ench} — view item details` : 'View item details';
}
