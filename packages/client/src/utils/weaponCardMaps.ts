/**
 * 0.8.342 (round 2 — a user's pact weapon): the held weapons' OWN printed die and proficiency bonus, by item name.
 *
 * The quick power math (`usePowerUsage`) prices a weapon from a NAME table: "Blade of Annihilation" (the Infernal Pact
 * Weapon, a 1d12 +2 weapon renamed for its item) is in no table, so the cards rolled it as a 1d8 with no proficiency
 * bonus. Its card says what it is. The delve seat already hands the cards' dice to the math (0.8.319) and, since
 * 0.8.342, their proficiency; the tabletop's player drawer (VttPage) had neither. Both read these maps now.
 *
 * `itemProficiency` is 0 for a weapon the build is not proficient with (the stamped proficiency list, when the save
 * has one — the sheet workup's `ctx.proficient`), and the math only reads it for a name its table does not know.
 */
import { baseEntryId } from './entryId.js';
import { isProficient } from './weaponProficient.js';

export interface WeaponCard {
  /** The row's own name — the name the power math looks the weapon up by. */
  name: string;
  fields?: Record<string, string> | null;
}

export function weaponCardMaps(
  cards: ReadonlyArray<WeaponCard>,
  proficiencies?: ReadonlyArray<string> | null,
): { itemDice: Record<string, string>; itemProficiency: Record<string, number>; itemGroups: Record<string, string[]>; itemEnhancement: Record<string, number> } {
  const itemDice: Record<string, string> = {};
  const itemProficiency: Record<string, number> = {};
  /** 0.8.362 (C1KXpVa5): each weapon card's printed groups ("Light Blade") — the requirement a power names
   *  (utils/requiredWeapon.ts) is judged on a carried row the .dnd4e import saved with no group of its own. */
  const itemGroups: Record<string, string[]> = {};
  /** 0.8.362 (C1KXpVa5): a magic item's printed Enhancement ("+3 Attack rolls and damage rolls") — what the power
   *  math reads for a row saved without its number (an imported ki focus), as the builder reads the same line. */
  const itemEnhancement: Record<string, number> = {};
  for (const card of cards) {
    const f = card.fields ?? {};
    const enh = parseInt(String(f['Enhancement'] ?? '').trim(), 10);
    if (Number.isFinite(enh) && enh > 0) itemEnhancement[card.name] = enh;
    const die = String(f['Damage'] ?? '').trim();
    if (/^\d+d\d+$/i.test(die)) {
      itemDice[card.name] = die;
      const groups = String(f['Group'] ?? '').split(/[,/]/).map(g => g.trim().toLowerCase()).filter(Boolean);
      if (groups.length) itemGroups[card.name] = groups;
    }
    const prof = parseInt(String(f['Proficiency Bonus'] ?? '').trim(), 10);
    if (Number.isFinite(prof) && prof > 0) {
      itemProficiency[card.name] = proficiencies == null
        || isProficient([...proficiencies], card.name, String(f['Weapon Category'] ?? ''), f['_Counts As Weapon']) ? prof : 0;
    }
  }
  return { itemDice, itemProficiency, itemGroups, itemEnhancement };
}

const HAND_SLOTS = new Set(['mainHand', 'offHand', 'weapon', 'implement']);

/** A saved build's held rows (main hand, off hand, implement) — the ones whose cards the math reads. */
function heldRows(build: unknown): Array<Record<string, unknown>> {
  const rows = (build as { selectedEquipment?: unknown } | null)?.selectedEquipment;
  if (!Array.isArray(rows)) return [];
  return (rows as Array<Record<string, unknown>>).filter(r =>
    typeof r.id === 'string' && r.id && typeof r.name === 'string' && HAND_SLOTS.has(String(r.equippedSlot ?? '')));
}

/** What the held rows are, as one string — a reader re-reads the cards only when this changes. */
export function heldWeaponKey(build: unknown): string {
  return heldRows(build).map(r => `${r.id}:${r.name}:${r.equippedSlot}`).join('|');
}

/** The cards of a saved build's held rows, read the way the power cards are (`/api/entries/{id}` —
 *  utils/powerDetails.ts). A card that does not load is left out: the math then falls back to its name table, as
 *  before. */
export async function fetchHeldWeaponCards(build: unknown): Promise<WeaponCard[]> {
  const held = heldRows(build);
  if (held.length === 0) return [];
  // api/client reads import.meta.env at module load (Vite-coupled) — lazy, as fetchPowerDetails does.
  const { api } = await import('../api/client.js');
  // In row order, so two rows of one name resolve the way the seat's item list does (the later row's card wins).
  const cards = await Promise.all(held.map(async (r): Promise<WeaponCard | null> => {
    try {
      const { entry } = await api.getEntry(baseEntryId(r.id as string));
      const fields = (entry as unknown as { fields?: Record<string, string> }).fields;
      return fields && Object.keys(fields).length > 0 ? { name: r.name as string, fields } : null;
    } catch { return null; /* this card stays unknown — the name table answers for it */ }
  }));
  return cards.filter((c): c is WeaponCard => !!c);
}
