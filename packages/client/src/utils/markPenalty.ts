/**
 * 0.8.366 (Enr252Ol — "Mark of Warding not applying to Marks": the campaign table's pop-up said "-2 to attack
 * rolls" for a creature the reporter's Warforged Warden had marked; earlier: UtnQLLbf, 0.8.362, delve only).
 *
 * Mark of Warding: "Whenever you mark an enemy, that enemy takes a -3 penalty to attack rolls for attacks that don't
 * target you instead of the normal -2 penalty." 0.8.362 read that sentence into a standing flag the ENGINE reads where the
 * attack term is made (shared combat/defenseBoostFlags1129 `markPenaltyOf`), so the delve and an engine-run fight at the
 * campaign table rolled -3 — but every word the table prints said -2 (the condition's rules line, the token pop-up's mark
 * line, the delve's cards), and the by-hand table's own roll took a hard -2. This is the one reader for all of them:
 *
 *  - a mark the engine mirrored onto a token carries its number (`markPenalty`, useEngineMirrors);
 *  - otherwise the marker's held features are read by the same compiler the seat uses (`markPenaltyFromSources`), once
 *    per marking character (VttPage's lazy lookup), and the number is looked up by the marker's name;
 *  - nothing known: the printed 2.
 */
import { compileFeature, type FeatureCompileCtx, type FeatureKind } from '@heroic4e/shared/combat/compileFeature.js';
import { flagNumber, MARK_PENALTY } from '@heroic4e/shared/combat/defenseBoostFlags1129.js';
import type { AbilityKey } from '@heroic4e/shared/combat/types.js';
import { PRINTED_MARK_PENALTY } from './markWords.js';

/** The penalty a creature marked by the owner of these standing flags takes — the shared `markPenaltyOf`, said with the
 *  flag reader every built shared package has. */
export function markPenaltyOfFlags(features: readonly string[] | undefined): number {
  return flagNumber(features, MARK_PENALTY) || PRINTED_MARK_PENALTY;
}

export interface MarkFeatureSource { id: string; name: string; kind: FeatureKind; text: string | null; hasBuilderRules?: boolean }

/** The penalty a creature marked by the owner of these held features takes (2 unless one of them deepens it). */
export function markPenaltyFromSources(sources: readonly MarkFeatureSource[], level: number): number {
  const abilities = { str: 10, con: 10, dex: 10, int: 10, wis: 10, cha: 10 } as Record<AbilityKey, number>;
  const ctx: FeatureCompileCtx = { level: level || 1, abilities, className: null } as FeatureCompileCtx;
  const flags: string[] = [];
  for (const s of sources) {
    // Only a text that speaks of marks can change the number; the rest are not compiled for this.
    if (!s.text || !/\bmark/i.test(s.text)) continue;
    try { flags.push(...(compileFeature({ id: s.id, name: s.name, kind: s.kind, text: s.text, hasBuilderRules: !!s.hasBuilderRules }, ctx).features ?? [])); }
    catch { /* a feature the compiler refuses changes nothing here */ }
  }
  return markPenaltyOfFlags(flags);
}

// The words and the per-mark reader live in the light module (0.8.367, lane C) so pages without the compiler share them.
export { PRINTED_MARK_PENALTY, markerNameOf, markPenaltyFor, markPenaltyNumber, markEffectWords, markReminderWords, type MarkConditionLike } from './markWords.js';
