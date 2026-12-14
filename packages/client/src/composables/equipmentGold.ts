/**
 * Gold accounting for selected equipment.
 *
 * An item acquired with "Take" (found/gifted gear) carries
 * `acquiredFree: true` and does not count against the gold budget.
 * Items from older saves have no flag and count as bought.
 * An attached enchantment's cost rides the base item's bought/taken status.
 */

export interface GoldCountable {
  goldCost?: number;
  acquiredFree?: boolean;
  /** Stack size for consumables (absent = 1). */
  quantity?: number;
  /** Attached enchantment (magic template on a base item). A free-taken
   *  enchantment ("Take" in enchant mode) is excluded even on a bought base. */
  enchantment?: { goldCost?: number; acquiredFree?: boolean } | null;
  /** Attached dragonshard augment — same accounting as an enchantment. */
  augment?: { goldCost?: number; acquiredFree?: boolean } | null;
}

export function computeSpentGold(items: GoldCountable[]): number {
  return items.reduce((sum, e) => {
    // A FREE base must not swallow a PAID enchantment riding on it
    // (launch-day report: a bought +2 template imprinted onto taken
    // gear vanished from the spend — "free" leather with a 3,400 gp
    // enchant counted as 0).
    const baseCost = e.acquiredFree ? 0 : (e.goldCost ?? 0);
    const enchCost = e.enchantment && !e.enchantment.acquiredFree ? (e.enchantment.goldCost ?? 0) : 0;
    const augCost = e.augment && !e.augment.acquiredFree ? (e.augment.goldCost ?? 0) : 0;
    return sum + (baseCost + enchCost + augCost) * (e.quantity ?? 1);
  }, 0);
}

/** The starting-gold preset a character's mode resolves to.
 *  `null` = a character that has never been saved: the DMG p.143 package
 *  above level 1, the site curve at level 1 (both are 100 gp there). A save
 *  writes the resolved preset, so it stops following the level from then on.
 *  An explicit 'standard' or 'dmg1' always wins. Saves from before 0.8.317
 *  load as 'standard' so their budget never moves under them (a
 *  level-25 character opened on 4,050 gp against the book's 2,800,000). */
export function resolveStartingGoldMode(
  mode: 'dmg1' | 'standard' | null | undefined,
  level: number,
): 'dmg1' | 'standard' {
  if (mode === 'dmg1' || mode === 'standard') return mode;
  return level > 1 ? 'dmg1' : 'standard';
}

/** Saved `startingGoldMode` → store value. Anything but 'dmg1' (null,
 *  absent — every pre-0.8.317 save) keeps the site standard it always had.
 *  A loaded character is never back on the unsaved default. */
export function loadStartingGoldMode(saved: unknown): 'dmg1' | 'standard' {
  return saved === 'dmg1' ? 'dmg1' : 'standard';
}
