/**
 * 0.8.353 (lane O-ITEMS2 — lIaMPYTEGukkq3SOTukQ): the magic item daily allowance on the character sheet and
 * at the campaign table (the delve's engine already counted it). One rule (shared rules/itemDailyBudget): one magic item
 * daily power a day at heroic, two at paragon, three at epic, plus one per milestone since the extended rest. The sheet
 * and the table count the item daily cards marked used in the character's live doc (`powersUsed`); a use past the
 * allowance is warned about, not refused (the table and the sheet are by hand).
 */
import { itemDailiesUsedOf, itemDailyBudgetLine } from '@heroic4e/shared/rules/itemDailyBudget.js';

export interface ItemDailyBudgetView { text: string; spent: boolean; used: number; allowance: number }

/** The line for these item daily card ids, or null when the character carries no item daily power. */
export function itemDailyBudgetView(level: number, milestones: number, itemDailyIds: readonly string[], used: ReadonlySet<string> | Readonly<Record<string, boolean>> | null | undefined): ItemDailyBudgetView | null {
  if (!itemDailyIds.length) return null;
  const marks: Record<string, boolean> = used instanceof Set ? Object.fromEntries([...used].map(k => [k, true])) : { ...((used ?? {}) as Record<string, boolean>) };
  const n = itemDailiesUsedOf(marks, itemDailyIds);
  const line = itemDailyBudgetLine(level, milestones, n);
  return { text: line.text, spent: line.spent, used: n, allowance: line.allowance };
}

/** Whether marking `cardId` used now would go past the allowance (a warning to show; the mark is still made). */
export function overItemDailyAllowance(budget: ItemDailyBudgetView | null, cardId: string, itemDailyIds: readonly string[], alreadyUsed: boolean): boolean {
  return !!budget && !alreadyUsed && itemDailyIds.includes(cardId) && budget.used >= budget.allowance;
}
