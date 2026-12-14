/**
 * 0.8.366 (1lD3s05x, ohCi0atm): which campaign map a table token stands on.
 *
 * A campaign's tokens are one collection (campaigns/{cid}/session/current/tokens). Until this release a token named no
 * map, so a token belonged to whatever map the table showed: when the DM put up another map the old map's token
 * documents stayed in the collection (the DM's screen only dropped them from memory), and the next open of the table
 * — every seat, a reload, a phone — laid every one of them on the new map, defeated monsters included. Each token now
 * carries `mapId`, and a table shows the tokens of the map in view and no other.
 *
 * A document written before has no `mapId`: it is the session's map's (the map the table was on when it was last
 * written — the only map the old code could have meant), and the DM's tab writes that on it.
 */

export interface MapBound { mapId?: string | null }

/** The map a token stands on: its own field, else (an older document) the session's map; null when neither is known. */
export function tokenMapOf(token: MapBound, sessionMapId: string | null): string | null {
  return typeof token.mapId === 'string' && token.mapId ? token.mapId : (sessionMapId || null);
}

/**
 * Does this token belong on the map in view? `viewMapId` null = no map in view yet (or a table that does not keep
 * tokens per map, a delve): every token. A token whose map is not known (an older document while the session names
 * no map) is shown, as before.
 */
export function tokenOnMap(token: MapBound, viewMapId: string | null, sessionMapId: string | null): boolean {
  if (!viewMapId) return true;
  const m = tokenMapOf(token, sessionMapId);
  return m == null || m === viewMapId;
}

/**
 * Should the map file's own tokens (placed in the Map Builder) be put on the table as this map goes up? Only the first
 * time the map is ever on this campaign's table: no runtime record for it and no token on it. A map that has been on
 * the table keeps what play left there — the tokens removed in play stay removed.
 */
export function seedMapTokens(opts: { mapHasRuntime: boolean; tokensOnMap: number; bakedTokens: number }): boolean {
  return !opts.mapHasRuntime && opts.tokensOnMap === 0 && opts.bakedTokens > 0;
}
