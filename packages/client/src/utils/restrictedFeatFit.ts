/**
 * A feat slot of a restricted kind (Traveler's Harlequin's Master of Many Paths: "one additional feat, which must be a
 * class-specific multiclass feat"; Multiclass Mastery's two multiclass feats; the Radiant Fist's divinity feat — see
 * restrictedFeatSlots.ts) holds only a feat of that kind. The builder does not bind feats to slots, so the test is
 * whether the taken feats can be SEATED: every feat beyond the ordinary slots must sit in a restricted slot whose
 * category it carries. A feat is refused when taking it would leave a feat with no seat — which happens only once the
 * ordinary slots are full, so that is when the list narrows to the open slot's kind.
 *
 * A feat's kinds are its compendium category_refs (the feat list sends them as `categoryRefs`). Without them (an older
 * server) a class-specific multiclass slot falls back to the list's `multiclassTarget`, which the server derives from
 * the same refs; any other kind is then unknown, and an unknown feat is never refused (it may sit anywhere).
 */
import { restrictionLabel } from './restrictedFeatSlots.js';

export interface RestrictedSeat {
  categoryRef: string;
  restriction: string;
  sourceEntryName: string;
}

export interface FeatKinds {
  categoryRefs?: readonly string[] | null;
  multiclassTarget?: string | null;
}

const CLASS_SPECIFIC = 'ID_INTERNAL_CATEGORY_CLASS-SPECIFIC_MULTICLASS';

/** true / false, or null when the feat's kinds are not known. */
export function featFitsCategory(feat: FeatKinds | null | undefined, categoryRef: string): boolean | null {
  if (!feat) return null;
  const want = categoryRef.toUpperCase();
  if (Array.isArray(feat.categoryRefs)) return feat.categoryRefs.some(r => String(r).toUpperCase() === want);
  if (want === CLASS_SPECIFIC && feat.multiclassTarget !== undefined) return !!feat.multiclassTarget;
  return null;
}

/** Largest number of feats seated in restricted slots (Kuhn's augmenting paths; a handful of slots). */
function maxSeated(feats: ReadonlyArray<FeatKinds | null>, seats: readonly RestrictedSeat[]): number {
  const seatOf: number[] = seats.map(() => -1);
  const fits = (f: number, s: number): boolean => featFitsCategory(feats[f], seats[s].categoryRef) !== false;
  const tryFeat = (f: number, seen: boolean[]): boolean => {
    for (let s = 0; s < seats.length; s++) {
      if (seen[s] || !fits(f, s)) continue;
      seen[s] = true;
      if (seatOf[s] < 0 || tryFeat(seatOf[s], seen)) { seatOf[s] = f; return true; }
    }
    return false;
  };
  let n = 0;
  for (let f = 0; f < feats.length; f++) if (tryFeat(f, seats.map(() => false))) n++;
  return n;
}

/** Can these feats all be seated in `ordinarySlots` ordinary slots plus the restricted ones? */
export function featsSeatable(feats: ReadonlyArray<FeatKinds | null>, ordinarySlots: number, seats: readonly RestrictedSeat[]): boolean {
  if (feats.length <= Math.max(0, ordinarySlots)) return true;
  return feats.length - maxSeated(feats, seats) <= Math.max(0, ordinarySlots);
}

/**
 * Why `candidate` may not be taken next to `taken` (a sentence), or null when it may. Only a seating failure the
 * candidate itself causes is reported — a saved build that is already unseatable is not blamed on every row.
 */
export function restrictedSlotRefusal(
  candidate: FeatKinds | null,
  taken: ReadonlyArray<FeatKinds | null>,
  ordinarySlots: number,
  seats: readonly RestrictedSeat[],
): string | null {
  if (!seats.length) return null;
  if (featsSeatable([...taken, candidate], ordinarySlots, seats)) return null;
  if (!featsSeatable(taken, ordinarySlots, seats)) return null;
  const kinds = [...new Set(seats.map(s => `a ${s.restriction || restrictionLabel(s.categoryRef)} (${s.sourceEntryName})`))];
  return `Your open feat slot takes only ${kinds.join(' or ')}`;
}
