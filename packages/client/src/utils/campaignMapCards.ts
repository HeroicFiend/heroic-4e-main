/**
 * lane V (ET5feUeG): the campaign Library's Maps tab showed a blank glyph and the first eight characters
 * of each map's id ("Kr5svqzi…") for every map, and the cards did nothing. A card now shows the map's saved name and
 * thumbnail, and opens the map on the table.
 */

export interface MapCardData { name: string | null; thumbnailDataUrl: string | null; unreadable?: boolean }

export interface MapCardView {
  id: string;
  /** The words under the picture — the map's name, never its id. */
  title: string;
  thumb: string | null;
  /** The map document is gone (deleted in My Content) or could not be read. */
  missing: boolean;
  /** Where a click on the card goes: the table, with this map loaded (absent for a missing map). */
  to: { path: string; query: { map: string } } | null;
}

/** `card` undefined = still loading; null = the map document does not exist. */
export function mapCardView(campaignId: string, mapId: string, card: MapCardData | null | undefined): MapCardView {
  if (card === undefined) return { id: mapId, title: 'Loading…', thumb: null, missing: false, to: null };
  if (card === null) return { id: mapId, title: 'Map not found (deleted?)', thumb: null, missing: true, to: null };
  if (card.unreadable) return { id: mapId, title: 'Map could not be read', thumb: null, missing: true, to: null };
  const thumb = typeof card.thumbnailDataUrl === 'string' && /^data:image\//.test(card.thumbnailDataUrl) ? card.thumbnailDataUrl : null;
  return {
    id: mapId,
    title: card.name?.trim() || 'Untitled map',
    thumb,
    missing: false,
    to: { path: `/campaign/${campaignId}/vtt`, query: { map: mapId } },
  };
}

/** The map the table opens on: `?map=` when it is one of the campaign's maps (the Library's card), first; then the
 *  live session's map, then the rest of the campaign's maps. */
export function tableMapCandidates(queryMap: unknown, sessionMapId: string | null, sharedMapIds: readonly string[]): string[] {
  const asked = typeof queryMap === 'string' && sharedMapIds.includes(queryMap) ? queryMap : null;
  return [...new Set([asked, sessionMapId, ...sharedMapIds].filter((id): id is string => !!id))];
}
