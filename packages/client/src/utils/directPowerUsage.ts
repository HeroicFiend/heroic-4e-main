/**
 * A `modify` that names a power and re-states its usage (0.8.362; H7cvmyZ4 — "the At-Will Powers from
 * the Binder should be added as encounter powers. They are instead added as at-will powers").
 *
 * The data, as prod serves it (2026-11-29):
 *   Star Pact (Binding Initate) ID_FMP_FEAT_3633_STARPACT:  grant ID_FMP_POWER_13912 (Hidden Lore)
 *                                                           modify name="ID_FMP_POWER_13912" type="Power"
 *                                                                  Field="Power Usage" value="Encounter"   (and 13913)
 *   Initiate of the Faith ID_FMP_FEAT_333: Healing Word … Field="Power Usage" value="Daily"
 *   Master Trickster, Healing Word (Druid), the Arcanist / Mage / Witch Cantrips, wands and staffs: the same shape.
 * "You gain the at-will attack power and the utility power it grants at 1st level as encounter powers." The store
 * folded these into the power's modifications as plain field rows; only a row marked as a usage override changes the
 * card's usage (shared applyPowerFieldModifications), and only select-scoped ones were marked (rules/selectPowerUsage),
 * so the granted powers kept their printed At-Will.
 *
 * The interpreter has already honoured the modify's `requires` (a wand's "!ID_FMP_POWER_1400": only when you do not
 * have the power some other way) before the row reaches ctx.modifications, so what reaches here applies.
 */

export interface UsageModifyRow {
  targetName?: string | null;
  targetType?: string | null;
  field?: string | null;
  value?: string | null;
  selectTarget?: string | null;
}

const USAGE_WORDS: Record<string, string> = { 'at-will': 'At-Will', 'encounter': 'Encounter', 'daily': 'Daily' };

/** The usage a direct (not select-scoped) Power Usage modify gives its named power, or null. */
export function directPowerUsage(m: UsageModifyRow): string | null {
  if (!m.targetName || m.selectTarget) return null;
  if (m.targetType && m.targetType.trim().toLowerCase() !== 'power') return null;
  if ((m.field ?? '').trim().toLowerCase() !== 'power usage') return null;
  return USAGE_WORDS[(m.value ?? '').trim().toLowerCase()] ?? null;
}

/** Power (id or name, lowercase) → usage, from the build's modifications; a later row wins. Named also by the
 *  power's display name when the rule names it by id (`nameOf`). */
export function directPowerUsages(rows: readonly UsageModifyRow[], nameOf?: (id: string) => string | undefined | null): Map<string, string> {
  const out = new Map<string, string>();
  for (const m of rows) {
    const usage = directPowerUsage(m);
    if (!usage) continue;
    const target = m.targetName!.trim();
    out.set(target.toLowerCase(), usage);
    const name = /^ID_/i.test(target) ? nameOf?.(target) : null;
    if (name) out.set(name.toLowerCase(), usage);
  }
  return out;
}
