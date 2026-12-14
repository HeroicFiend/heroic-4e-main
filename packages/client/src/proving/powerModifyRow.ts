/**
 * Lane E1 (UtnQLLbf — "it's showing i have 3 uses of healing word … i have only 1"): one build root's
 * `modify Type="Power"` rule as the row the seated card folds in (`applyPowerFieldModifications`), or null when this path
 * cannot honour it.
 *
 * Initiate of the Faith and Sentinel Initiate grant the cleric's healing word with two modifies: Power Usage = "Daily" and
 * Special = "" (erased). The seat used to keep neither: a replacement value was left for "the reader that knows what it
 * means" (none read Power Usage), and an empty value was dropped outright — so the card kept the cleric's Special, "You can
 * use this power twice per encounter … three times at 16th level", and showed three uses an encounter. Now a Power Usage
 * modify is the card's usage (`usageOverride`, the flag the Dilettante pick already rides) and an empty Special erases the
 * card's (`clearsSpecial`). The same reading gives Warrior of the Wild's Hunter's Quarry and Student of Malediction's
 * Warlock's Curse their once-an-encounter usage, and Diverse Focus its daily pair.
 *
 * Fails closed as before: a rule gated on `requires` / `wearing` (state this path does not have) and a rule naming "this"
 * are skipped.
 */
export interface PowerModifyRow {
  /** The power the rule names, lowercase (the map key). */
  key: string;
  row: { field: string; value?: string; listAddition?: string; usageOverride?: boolean; clearsSpecial?: boolean; source: string };
}

export function powerModifyRow(attrs: Record<string, string> | null | undefined, source: string): PowerModifyRow | null {
  const a = attrs ?? {};
  if ((a.type ?? a.Type ?? '').trim().toLowerCase() !== 'power') return null;
  if (a.requires ?? a.Requires ?? a.wearing ?? a.Wearing) return null;
  const name = (a.name ?? a.Name ?? '').trim();
  const field = (a.Field ?? a.field ?? '').trim();
  if (!name || !field || name.toLowerCase() === 'this') return null;
  const value = (a.value ?? a.Value ?? '').trim();
  const listAddition = (a['list-addition'] ?? a['list-add'] ?? '').trim();
  const f = field.toLowerCase();
  const clearsSpecial = f === 'special' && !value && !listAddition && ('value' in a || 'Value' in a);
  if (!value && !listAddition && !clearsSpecial) return null;
  return {
    key: name.toLowerCase(),
    row: {
      field,
      ...(value ? { value } : {}),
      ...(listAddition ? { listAddition } : {}),
      ...(f === 'power usage' && value ? { usageOverride: true } : {}),
      ...(clearsSpecial ? { clearsSpecial: true } : {}),
      source,
    },
  };
}
