/**
 * 0.8.354 (tracker uUt8YDIxS3ympd1nXFv1 — "The wizard gets two daily powers … you get 1 daily power use, and
 * get to choose between two of them. When I used the first power, the second did not go away and I was able to use both
 * in the same encounter"): a spellbook's pairs.
 *
 * RULES (PHB p.158, Wizard — Spellbook): "Daily and Utility Spells: Your spellbook also holds your daily and utility
 * spells. You begin knowing two daily spells … Each time you gain a level that lets you select a wizard daily spell or
 * a wizard utility spell, choose two different daily spells or utility spells of that level to add to your book. After
 * an extended rest, you can prepare a number of daily and utility spells according to what you can cast per day for
 * your level. You can't prepare the same spell twice." — two known per slot, one of them castable that day.
 *
 * The builder already seats the second spell as its own slot (the 📖 "spellbook copy", whose source names the feature:
 * Spellbook, Sword Magic, Remembered Wizardry, Aerenal Arcanist). Nothing downstream knew the two were one slot's: the
 * campaign table and the delve gave the wizard both dailies of every level every day. This names the pairs — each book
 * copy with the class slot of its own usage and level — so the readers can hold them to one use between them.
 *
 * Simplification, said where it shows: the day's prepared spell is the one of the pair that is USED first (the rule has
 * it chosen after the extended rest); the other is then not prepared until the next extended rest.
 *
 * Pure — tested in tests/unit/r354-spellbook-pairs.test.ts.
 */

export interface SlotLike { usage: string; slotLevel: number; source?: string | null }
export interface PickLike { id: string; name: string; internalId?: string }
export interface SpellbookPair { usage: string; level: number; a: PickLike; b: PickLike }

/** A slot the build earns as a spellbook's second spell (the builder's own badge reads the same words). */
export const SPELLBOOK_SLOT_SOURCE = /spellbook|sword magic|remembered wizardry|aerenal arcanist/i;

export function isSpellbookSlot(slot: SlotLike): boolean {
  return SPELLBOOK_SLOT_SOURCE.test(slot.source ?? '');
}

/** The usages a spellbook holds two spells per slot of (never at-wills — a class's two at-will picks are both its own). */
const PAIRED_USAGES = new Set(['Encounter', 'Daily', 'Utility']);

/**
 * The pairs among a build's power slots: `slots` in the store's order (a pick's key is `<usage>:<index within the
 * usage>`), `picks` the saved slot → power map. Two shapes, as the compendium's own rules seat them (read off the
 * tester's characters, 2026-11-11):
 *
 *  - the PHB Wizard: the second spell is a slot whose SOURCE is the feature ("Spellbook"), beside the class's own slot
 *    of the same usage and level (source "1", "5" — the level entry). A book copy pairs with the first unpaired class
 *    slot of its usage and level;
 *  - the Essentials Mage ("Mage's Spellbook"): the level entry itself grants the pick TWICE — two slots of one usage,
 *    level and source ("Level 1 Mage Daily Powers" ×2, and the same for its encounter and utility spells). Read only
 *    when the build has a spellbook feature (`hasSpellbookFeature`): any other class's two picks at a level are two
 *    powers it has.
 *
 * A copy with no twin, or a pair with either spell unpicked or the same spell twice, is no pair.
 */
export function spellbookPairsOf(
  slots: ReadonlyArray<SlotLike>,
  picks: Readonly<Record<string, PickLike | null | undefined>>,
  hasSpellbookFeature = false,
): SpellbookPair[] {
  const perUsage: Record<string, number> = {};
  const keyed = slots.map((s) => {
    const i = perUsage[s.usage] ?? 0;
    perUsage[s.usage] = i + 1;
    return { ...s, key: `${s.usage}:${i}`, book: isSpellbookSlot(s) };
  });
  const out: SpellbookPair[] = [];
  const taken = new Set<string>();
  const pair = (usage: string, level: number, aKey: string, bKey: string): void => {
    const a = picks[aKey];
    const b = picks[bKey];
    if (!a?.id || !b?.id || a.id === b.id) return;
    out.push({ usage, level, a: { id: a.id, name: a.name, ...(a.internalId ? { internalId: a.internalId } : {}) }, b: { id: b.id, name: b.name, ...(b.internalId ? { internalId: b.internalId } : {}) } });
  };
  for (const copy of keyed.filter(s => s.book && PAIRED_USAGES.has(s.usage))) {
    const base = keyed.find(s => !s.book && !taken.has(s.key) && s.usage === copy.usage && s.slotLevel === copy.slotLevel);
    if (!base) continue;
    taken.add(base.key);
    taken.add(copy.key);
    pair(copy.usage, copy.slotLevel, base.key, copy.key);
  }
  if (hasSpellbookFeature) {
    const groups = new Map<string, typeof keyed>();
    for (const s of keyed) {
      if (s.book || taken.has(s.key) || !PAIRED_USAGES.has(s.usage) || !s.source) continue;
      const g = `${s.usage}|${s.slotLevel}|${s.source}`;
      groups.set(g, [...(groups.get(g) ?? []), s]);
    }
    for (const g of groups.values()) {
      if (g.length !== 2) continue;
      pair(g[0].usage, g[0].slotLevel, g[0].key, g[1].key);
    }
  }
  return out;
}

/** Does the build have a spellbook feature (the names the rules granted — "Spellbook", "Mage's Spellbook")? */
export function hasSpellbookFeature(grantedNames: Iterable<string>): boolean {
  for (const n of grantedNames) if (/\bspellbook\b/i.test(n)) return true;
  return false;
}

/** The stamp's shape: each pair as the two powers' ids and names (ids as the build saved them, and their internal ids). */
export interface StampedSpellbookPair { usage: string; level: number; ids: [string, string]; internalIds?: [string | null, string | null]; names: [string, string] }

export function stampSpellbookPairs(pairs: ReadonlyArray<SpellbookPair>): StampedSpellbookPair[] {
  return pairs.map(p => ({
    usage: p.usage, level: p.level, ids: [p.a.id, p.b.id], names: [p.a.name, p.b.name],
    ...(p.a.internalId || p.b.internalId ? { internalIds: [p.a.internalId ?? null, p.b.internalId ?? null] as [string | null, string | null] } : {}),
  }));
}

/**
 * The by-hand table's record of the day's prepared spell: a mark `prepared:<power id>` in the live doc's
 * `powerUsesSpent` — the one map that already means "spent today, back after an extended rest" (a short rest leaves it,
 * so a Mage's prepared ENCOUNTER spell stays the day's choice when the spell itself comes back).
 */
export const PREPARED_MARK = 'prepared:';
export const preparedMark = (powerId: string): string => `${PREPARED_MARK}${powerId}`;

/**
 * Given the stamped pairs and what has been cast today, the spells that are NOT prepared: for each pair with exactly
 * one spell chosen, the other one — keyed by its id, with the name of the spell that was prepared instead. "Chosen" is
 * the day's prepared mark (`isPrepared`), or, with no mark on either, the spell that is used right now (`isUsed`). A
 * pair with neither leaves both open (the first cast decides); with both (a table that allowed it) nothing more to say.
 */
export function unpreparedSpells(
  pairs: ReadonlyArray<StampedSpellbookPair> | null | undefined,
  isUsed: (id: string) => boolean,
  isPrepared: (id: string) => boolean = () => false,
): Map<string, string> {
  const out = new Map<string, string>();
  for (const p of pairs ?? []) {
    const any = (i: 0 | 1, f: (id: string) => boolean): boolean => f(p.ids[i]) || (!!p.internalIds?.[i] && f(p.internalIds[i]!));
    const marked: [boolean, boolean] = [any(0, isPrepared), any(1, isPrepared)];
    const chosen: [boolean, boolean] = marked[0] || marked[1] ? marked : [any(0, isUsed), any(1, isUsed)];
    if (chosen[0] === chosen[1]) continue;
    const idle: 0 | 1 = chosen[0] ? 1 : 0;
    const name = p.names[chosen[0] ? 0 : 1];
    out.set(p.ids[idle], name);
    if (p.internalIds?.[idle]) out.set(p.internalIds[idle]!, name);
  }
  return out;
}

/** The pair a power is in (by either of its ids), or null. */
export function spellbookPairOf(pairs: ReadonlyArray<StampedSpellbookPair> | null | undefined, powerId: string): StampedSpellbookPair | null {
  return (pairs ?? []).find(p => p.ids.includes(powerId) || (p.internalIds as Array<string | null> | undefined)?.includes(powerId) === true) ?? null;
}
