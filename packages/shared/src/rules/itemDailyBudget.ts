/**
 * 0.8.353 (lane O-ITEMS2 — lIaMPYTEGukkq3SOTukQ: Bracers of Archery's daily) — the MAGIC ITEM DAILY allowance
 * (PHB p.226, "Magic Item Daily Powers"; RC p.278): one magic item daily power a day at the heroic tier, two at paragon,
 * three at epic, and one more for each milestone reached since the last extended rest. One rule for the delve's engine,
 * the character sheet and the campaign table, so the three count the same.
 *
 * And the live doc's item keys: a carried item's limited power is marked under `item:<row>:<n>` (a daily or an encounter
 * card) or `consumed:<row>[:<n>]` (a consumable stack), utils/itemPowerCards in the client.
 */

/** How many magic item daily powers a creature of this level may use before its next extended rest. */
export function itemDailyAllowance(level: number, milestones: number): number {
  const tier = level >= 21 ? 3 : level >= 11 ? 2 : 1;
  return tier + Math.max(0, Math.floor(milestones || 0));
}

/** How many of these item daily cards are marked used (a card's id counted once). */
export function itemDailiesUsedOf(powersUsed: Readonly<Record<string, boolean>> | null | undefined, itemDailyIds: Iterable<string>): number {
  let n = 0;
  const seen = new Set<string>();
  for (const id of itemDailyIds) {
    if (seen.has(id)) continue;
    seen.add(id);
    if (powersUsed?.[id]) n += 1;
  }
  return n;
}

/** The sheet's and the table's line for the allowance ("Magic item dailies: 1 of 2 used today"), and whether none is left. */
export function itemDailyBudgetLine(level: number, milestones: number, used: number): { text: string; spent: boolean; allowance: number } {
  const allowance = itemDailyAllowance(level, milestones);
  const spent = used >= allowance;
  return { allowance, spent, text: `Magic item dailies: ${used} of ${allowance} used${spent ? ' — none left before your next milestone or extended rest' : ''}` };
}

/** Consumable keys survive an extended rest (a drunk potion is gone); every other use mark goes. */
export function keepConsumedMarks<T>(marks: Readonly<Record<string, T>> | null | undefined): Record<string, T> {
  const out: Record<string, T> = {};
  for (const [k, v] of Object.entries(marks ?? {})) if (k.startsWith('consumed:')) out[k] = v;
  return out;
}
