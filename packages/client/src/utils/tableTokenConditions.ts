/**
 * 0.8.363 (lane V1; 6xzbnASO, lane C's note): what a character's token carries at a campaign table, for
 * the character sheet's Conditions. A custom effect ("Hunter's Mark") and a condition that carries numbers ("-2 to all
 * defenses until the end of Wharton's next turn") live on the TOKEN (useTokenEffects.addCondition), not on the sheet's
 * live doc, which holds printed condition ids only — so the sheet never showed them. The sheet now lists them, read
 * only, each with its duration in words; they are removed at the table, where their clock runs.
 */
import { conditionName, conditionLine, DERIVED_STATES, type ConditionEntryLike } from './conditionTiming.js';

export interface TableTokenLike {
  id: string;
  name?: string | null;
  activeConditions?: ReadonlyArray<ConditionEntryLike & { note?: string | null }> | null;
}

export interface TableConditionLine {
  key: string;
  /** "Hunter's Mark", "Marked by Wharton". */
  name: string;
  /** The whole line: "Hunter's Mark (until the end of the encounter)". */
  line: string;
  note: string | null;
}

/** The entries a character's tokens carry that the sheet's own list does not already show, one line each. */
export function tableConditionLines(
  tokens: ReadonlyArray<TableTokenLike>,
  sheetConditionIds: ReadonlyArray<string>,
  heroName?: string | null,
): TableConditionLine[] {
  const onSheet = new Set(sheetConditionIds);
  const out: TableConditionLine[] = [];
  const seen = new Set<string>();
  for (const t of tokens) {
    for (const e of t.activeConditions ?? []) {
      if (!e?.conditionId || onSheet.has(e.conditionId) || DERIVED_STATES.has(e.conditionId)) continue;
      const key = `${t.id}:${e.conditionId}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const afflictedName = (heroName ?? t.name ?? '').trim() || null;
      out.push({
        key,
        name: conditionName(e.conditionId, e.label),
        line: conditionLine(e, { afflictedId: t.id, afflictedName }),
        note: (e.note ?? '').trim() || null,
      });
    }
  }
  return out;
}
