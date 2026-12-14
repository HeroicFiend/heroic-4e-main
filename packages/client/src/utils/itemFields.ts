/**
 * Item field helpers — the compendium names item power fields inconsistently:
 * "Power", "Power (Daily)", "Utility Power (Consumable ✦ Healing)",
 * "Attack Power (Encounter)", … Exact-key lookups miss most of them, which
 * left item powers invisible on cards and killed the session daily-use toggle.
 */

const POWER_KEY = /(^|\s)Power($|\s|\()/;

/** First power-ish field on an item: label (the key) + text. */
export function itemPowerField(
  fields: Record<string, string> | null | undefined,
): { label: string; text: string } | null {
  if (!fields) return null;
  for (const [key, value] of Object.entries(fields)) {
    if (POWER_KEY.test(key) && value) return { label: key, text: value };
  }
  return null;
}

/** Whether the item has a limited-use (daily/consumable) power worth a
 *  session "used" toggle. At-will item properties don't need tracking. */
export function itemHasTrackablePower(
  fields: Record<string, string> | null | undefined,
): boolean {
  if (!fields) return false;
  for (const [key, value] of Object.entries(fields)) {
    if (!POWER_KEY.test(key) || !value) continue;
    if (/daily|consumable|encounter/i.test(key) || /\(daily|\(consumable|\(encounter/i.test(value)) return true;
  }
  return false;
}
