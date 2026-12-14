/**
 * 0.8.353 (V-CTABLE2 — V-CTABLE's "the DM's token undo for a character token restores HP/temp/conditions/ongoing only"):
 * the DM's Ctrl+Z after an edit on a CHARACTER's token puts back what that character's live doc held before the edit —
 * every field the edit changed (hit points, temporary hit points, surges, death saves, Second Wind, powers used, a
 * two-use card's count, conditions with their clocks and save-ends marks, ongoing damage) — and nothing the player
 * changed since.
 *
 * Three snapshots of the live doc: `before` (taken as the edit was made), `after` (the first server state that differed
 * from it — the edit landing) and `current` (now). The patch is liveVitalsMerge's per-field merge with `after` as the
 * baseline and `before` as the local side: a field the edit changed goes back; a field the player changed since keeps
 * the player's value; conditions as a set, powers per card. With no `after` seen (the edit never landed), `current`
 * stands in for it — the undo then restores every field that differs, as 0.8.351's did. Pure.
 */
import { liveVitalsPatch, vitalsOf } from './liveVitalsMerge.js';

type Doc = Record<string, unknown>;

const strList = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);
const strMap = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? { ...(v as Record<string, unknown>) } : {});

/** The live-doc patch that undoes one DM edit (empty object: nothing to put back). */
export function liveUndoPatch(before: Doc | null | undefined, after: Doc | null | undefined, current: Doc | null | undefined): Doc {
  if (!before) return {};
  const cur = current ?? {};
  const base = after ?? cur;
  const patch: Doc = { ...liveVitalsPatch(vitalsOf(base), vitalsOf(before), vitalsOf(cur)) };
  // Clocks and save-ends marks follow the conditions: a condition put back gets its old clock; one the edit added and
  // the undo takes off loses its clock; everything else keeps the current doc's.
  if (Array.isArray(patch.conditions)) {
    const conds = patch.conditions as string[];
    const bDur = strMap(before.conditionDurations);
    const cDur = strMap(cur.conditionDurations);
    const durations: Record<string, unknown> = {};
    for (const c of conds) { const d = c in cDur ? cDur[c] : bDur[c]; if (d !== undefined) durations[c] = d; }
    const bSave = new Set(strList(before.saveEnds));
    const cSave = new Set(strList(cur.saveEnds));
    patch.conditionDurations = durations;
    patch.saveEnds = conds.filter(c => cSave.has(c) || (!strList(cur.conditions).includes(c) && bSave.has(c)));
  }
  return patch;
}
