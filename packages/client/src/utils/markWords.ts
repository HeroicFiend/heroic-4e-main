/**
 * 0.8.367 (lane C): the words every page prints for a mark's penalty, in one small module with no compiler behind it,
 * so a data file (conditions4e), the standalone Encounter Tracker and the delve's cards can read it without loading the
 * feature compiler. `utils/markPenalty.ts` re-exports all of this and adds the readers that work the number out from a
 * marker's features (0.8.366, Enr252Ol: Mark of Warding gives -3 instead of the printed -2).
 */

/** The printed mark penalty (RC: "takes a -2 penalty to attack rolls for any attack that doesn't include the marking
 *  creature as a target"). A marker's own feature can make it larger. */
export const PRINTED_MARK_PENALTY = 2;

/** A mark condition as the table stores it. */
export interface MarkConditionLike { conditionId: string; source?: string | null; markerName?: string | null; markPenalty?: number | null }

/** The marker's name on a mark condition (its own field, else the source). */
export function markerNameOf(c: MarkConditionLike | null | undefined): string | null {
  return (c?.markerName || c?.source || '').trim() || null;
}

/** The penalty one mark gives: its own number (an engine mirror's), else the lookup by the marker's name, else 2. */
export function markPenaltyFor(c: MarkConditionLike | null | undefined, byMarker?: (markerName: string) => number | null | undefined): number {
  const own = typeof c?.markPenalty === 'number' && c.markPenalty > 0 ? c.markPenalty : null;
  if (own) return own;
  const name = markerNameOf(c);
  const looked = name && byMarker ? byMarker(name) : null;
  return typeof looked === 'number' && looked > 0 ? looked : PRINTED_MARK_PENALTY;
}

/** The penalty a creature's mark gives when only its number is known (absent or not positive: the printed 2). */
export function markPenaltyNumber(n: number | null | undefined): number {
  return markPenaltyFor({ conditionId: 'marked', markPenalty: n ?? null });
}

/** The mark's rules line, with its number: "-3 to attack rolls for attacks that don't include the marker." */
export function markEffectWords(penalty: number, markerName?: string | null): string {
  return `-${penalty} to attack rolls for attacks that don't include ${markerName?.trim() || 'the marker'}.`;
}

/** The short reminder a row prints beside the name: "-3 to attacks that leave the marker out". */
export function markReminderWords(penalty: number, markerName?: string | null): string {
  return `-${penalty} to attacks that leave ${markerName?.trim() || 'the marker'} out`;
}
