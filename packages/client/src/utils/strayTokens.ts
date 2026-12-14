/**
 * 0.8.367 (the 0.8.366 owed item; a user's table): tokens from before maps kept their own tokens.
 *
 * Until 0.8.366 a campaign's tokens were one pile for all its maps. 0.8.366 gives every token with no map to the map the
 * table is on, the first time the DM opens it (useTokenSync `claimUnmappedTokens`, and the DM tab's fill of a missing
 * `mapId`) — so a campaign with several maps got every old token on that one map. Production (read Dec 12): none of
 * the multi-map campaigns read had been opened since, every token still had no map (one campaign: 8 tokens, 5 of
 * them heroes, 3 maps).
 *
 * From this release the claim writes `stray: true` beside the map. A claim made by 0.8.366 itself wrote `mapId` alone
 * (no `updatedAt`), so such a token is one with a map whose document was last written before 0.8.366 went live. The DM
 * reviews them once: keep here, move to another map, remove; any choice writes `stray: false` (or removes the token).
 */

/** 0.8.366 went live Dec 12 2026 about 00:45 EST (05:45 UTC); a document last written before 05:00 UTC predates it. */
export const MAPS_KEPT_TOKENS_SINCE = Date.parse('2026-12-12T05:00:00Z');

export interface StrayCandidate {
  id: string;
  mapId?: string | null;
  stray?: boolean | null;
  updatedAtMs?: number;
  characterId?: string | null;
}

/** Was this token given its map by the one-time claim (and not yet reviewed)? */
export function isStrayToken(t: StrayCandidate): boolean {
  if (t.stray === true) return true;
  if (t.stray === false) return false;
  return !!t.mapId && typeof t.updatedAtMs === 'number' && t.updatedAtMs > 0 && t.updatedAtMs < MAPS_KEPT_TOKENS_SINCE;
}

/**
 * The tokens to review: claimed ones on a campaign of more than one map (a campaign of one map had only that map, so its
 * tokens were already where they belong).
 */
export function strayTokens<T extends StrayCandidate>(tokens: readonly T[], campaignMapIds: readonly string[]): T[] {
  if (campaignMapIds.length < 2) return [];
  return tokens.filter(isStrayToken);
}

export type StrayKind = 'hero' | 'creature' | 'trap' | 'marker';
/** What a token is, for the list: a hero (a character's token), a creature (a stat block), a trap, or a plain marker. */
export function strayKind(t: { characterId?: string | null; monsterData?: string | null; trapData?: string | null }): StrayKind {
  if (t.characterId) return 'hero';
  if (t.trapData) return 'trap';
  if (t.monsterData) return 'creature';
  return 'marker';
}
export const STRAY_KIND_LABEL: Record<StrayKind, string> = { hero: 'Hero', creature: 'Creature', trap: 'Trap', marker: 'Marker' };

/** A choice for one token: keep it on its map, move it to another, or remove it. */
export type StrayChoice = { do: 'keep' } | { do: 'move'; mapId: string } | { do: 'remove' };

/** "Remove all the ones that are not heroes": every non-hero row set to remove; a hero's row keeps its choice. */
export function removeAllButHeroes<T extends { id: string; characterId?: string | null }>(rows: readonly T[], choices: Record<string, StrayChoice>): Record<string, StrayChoice> {
  const next = { ...choices };
  for (const r of rows) if (!r.characterId) next[r.id] = { do: 'remove' };
  return next;
}

/** The heroes a set of choices would remove (each is confirmed by name before anything is done). */
export function heroesToRemove<T extends { id: string; characterId?: string | null }>(rows: readonly T[], choices: Record<string, StrayChoice>): T[] {
  return rows.filter(r => !!r.characterId && choices[r.id]?.do === 'remove');
}

/** Where the DM's "not now" is kept (per campaign, on this device). The review is found again in the Maps menu. */
export function strayReviewKey(campaignId: string): string {
  return `h4e-stray-review-later:${campaignId}`;
}
