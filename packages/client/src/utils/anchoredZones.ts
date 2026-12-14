/**
 * 0.8.349 (Discord #site-help): auras at a campaign table are zones anchored to a token
 * (`anchorTokenId` + `auraRadius`, VttPage "Add aura…"). Removing the token left its aura on the map for good —
 * nothing removed the zone, and the Zone Manager's dismiss never persisted at a table, so a refresh brought it back.
 * The two questions a table asks, as pure functions over the zone list.
 */
export interface AnchoredZoneLike {
  id: string;
  anchorTokenId?: string | null;
  auraRadius?: number | null;
}

/** The zones that ride on this token (its auras). */
export function zonesAnchoredTo<Z extends AnchoredZoneLike>(zones: readonly Z[], tokenId: string): Z[] {
  return zones.filter(z => z.anchorTokenId === tokenId);
}

/**
 * Anchored zones whose creature is no longer on the map — an aura left behind by a removed token. Judged only
 * when the table has tokens at all: an empty token list is a table still loading, not a table with every creature
 * gone, and pruning then would take live auras with it.
 */
export function orphanedAnchoredZones<Z extends AnchoredZoneLike>(
  zones: readonly Z[],
  tokens: ReadonlyArray<{ id: string }>,
): Z[] {
  if (tokens.length === 0) return [];
  const present = new Set(tokens.map(t => t.id));
  return zones.filter(z => !!z.anchorTokenId && !present.has(z.anchorTokenId));
}
