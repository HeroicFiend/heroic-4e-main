/**
 * 0.8.354 (tracker uUt8YDIxS3ympd1nXFv1 — "The wizard gets two daily powers"): a spellbook's pairs at an
 * engine seat (a delve, a table run with the engine).
 *
 * The seat compiles every picked power into its own card, so a wizard sat down with BOTH spells of every spellbook slot
 * usable. The engine already knows "one power offered several ways" — cards sharing a `variantGroup` share their use —
 * so the two spells of a pair are given one group (`spellbook:<id>|<id>`): casting one spends the pair, and the other
 * says why ("not prepared today — … was cast from the same spellbook slot", engine/attack.ts).
 *
 * Update 2 (W1-MAGE): each card also says which spell of the pair it is (`groupChoice`), so the first spell cast is
 * the day's choice: a Mage's ENCOUNTER pair used to come back whole after a short rest, and the seat could cast the
 * other spell in the next fight. The engine now holds the choice until an extended rest (engine/groupChoice.ts).
 *
 * Pure — tested in tests/unit/r354-spellbook-groups.test.ts.
 */
import type { StampedSpellbookPair } from '@heroic4e/shared/rules/spellbookPairs.js';

export const SPELLBOOK_GROUP = 'spellbook:';

/** Where each sheet power's cards start in the seat's card list (`from`), in the order the powers were compiled. */
export interface SheetCardSpan { ids: string[]; from: number }

/**
 * Give both spells of each pair (and every card either was seated as — a second range, a second hand) one shared-use
 * group. `spans[i]` owns `cards[spans[i].from .. spans[i+1].from)`. Returns the names paired, for the seat's lines.
 */
export function applySpellbookGroups<T extends { variantGroup?: string; groupChoice?: string; name: string }>(
  cards: T[],
  spans: ReadonlyArray<SheetCardSpan>,
  pairs: ReadonlyArray<StampedSpellbookPair> | null | undefined,
  end = cards.length,
): Array<{ a: string; b: string; usage: string; level: number }> {
  const out: Array<{ a: string; b: string; usage: string; level: number }> = [];
  const cardsOf = (id: string | null | undefined): T[] => {
    if (!id) return [];
    const i = spans.findIndex(s => s.ids.includes(id));
    if (i < 0) return [];
    return cards.slice(spans[i].from, i + 1 < spans.length ? spans[i + 1].from : end);
  };
  for (const p of pairs ?? []) {
    const a = cardsOf(p.ids[0]).length ? cardsOf(p.ids[0]) : cardsOf(p.internalIds?.[0]);
    const b = cardsOf(p.ids[1]).length ? cardsOf(p.ids[1]) : cardsOf(p.internalIds?.[1]);
    if (!a.length || !b.length) continue;
    const group = `${SPELLBOOK_GROUP}${p.ids[0]}|${p.ids[1]}`;
    for (const c of a) { c.variantGroup = group; c.groupChoice = p.ids[0]; }
    for (const c of b) { c.variantGroup = group; c.groupChoice = p.ids[1]; }
    out.push({ a: p.names[0], b: p.names[1], usage: p.usage, level: p.level });
  }
  return out;
}
