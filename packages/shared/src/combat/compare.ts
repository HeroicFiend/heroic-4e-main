/**
 * 0.8.330 (review fixes 2): the one comparator for every id and name tie-break the engine and the brain sort by.
 *
 * `String.prototype.localeCompare` without a locale uses the RUNTIME's default collation. A delve is played in the
 * player's browser and verified on the server by replaying its commands, and the two need not share a locale: Danish,
 * Lithuanian, Czech and Estonian collations order some letters differently from English, and every collation orders
 * case and punctuation its own way. A tie broken differently picks a different target, and the replay diverges.
 * Comparing UTF-16 code units is the same everywhere.
 */
export function byCodePoint(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}
