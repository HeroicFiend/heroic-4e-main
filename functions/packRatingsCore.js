/**
 * Homebrew pack ratings, the pure half. A pack's `ratingCount` and `ratingAverage` are shown on the pack page and in
 * the community browser; they are recounted here from the pack's ratings documents (homebrewPacks/{packId}/ratings/
 * {uid}, one per reader, 1–5 whole stars) and written by the trigger in packRatings.js with the Admin SDK. Clients
 * cannot write them (firestore.rules), so the shown numbers are always what the rating documents say.
 *
 * No Firebase imports: tests/unit/pack-ratings.test.ts drives it with plain objects.
 */

/** A rating counts when its stars are a whole number from 1 to 5 (the rules allow nothing else; older documents
 *  are read the same careful way). */
export function validStars(stars) {
  return Number.isInteger(stars) && stars >= 1 && stars <= 5;
}

/**
 * Count and average of a pack's ratings. `ratings` = the ratings documents' data (only `stars` is read).
 * The average is rounded to one decimal place, as the pages show it; no ratings = { 0, 0 }.
 */
export function summarizeRatings(ratings) {
  let count = 0;
  let sum = 0;
  for (const r of ratings ?? []) {
    const stars = r?.stars;
    if (!validStars(stars)) continue;
    count++;
    sum += stars;
  }
  return {
    ratingCount: count,
    ratingAverage: count > 0 ? Math.round((sum / count) * 10) / 10 : 0,
  };
}

/** The fields to write on the pack, or null when the pack already shows these numbers (no write, no echo). */
export function ratingFieldsToWrite(pack, summary) {
  if (!pack) return null;
  if (pack.ratingCount === summary.ratingCount && pack.ratingAverage === summary.ratingAverage) return null;
  return { ratingCount: summary.ratingCount, ratingAverage: summary.ratingAverage };
}
