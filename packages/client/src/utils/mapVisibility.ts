/**
 * 0.8.351 (V-PERM-B): My Content's map Public/Private toggle. The field the rules (`users/{uid}/editorMaps` read arm,
 * the public-only collection-group arm) and the community browse (listPublicMaps, CommunityPage) read is
 * `meta.visibility`; the toggle wrote a top-level `visibility` through updateEditorMap, which never published a map.
 *
 * The toggle offers Public and not-Public. Leaving Public keeps a map's sharing: a map shared with a campaign or with
 * people (`meta.campaignIds` / `meta.sharedWith`) goes back to 'shared', anything else to 'private'. A 'shared' map
 * reads "Shared" on the chip (it read "Private" before, though campaign players could open it).
 * scripts/map-visibility-audit-1105.mjs `intendedMetaVisibility` applies the same rule to the maps the old
 * toggle left behind.
 */
export type MapVisibility = 'private' | 'shared' | 'campaign' | 'public';

export interface MapVisibilityMeta {
  visibility?: MapVisibility | string | null;
  sharedWith?: readonly string[] | null;
  campaignIds?: readonly string[] | null;
}

/** Shared with anyone besides the owner (a campaign, or people). */
export function mapIsShared(m: MapVisibilityMeta): boolean {
  return (m.sharedWith?.length ?? 0) > 0 || (m.campaignIds?.length ?? 0) > 0;
}

/** The `meta.visibility` a click on the toggle writes. */
export function nextMapVisibility(m: MapVisibilityMeta): MapVisibility {
  if ((m.visibility ?? 'private') !== 'public') return 'public';
  return mapIsShared(m) ? 'shared' : 'private';
}

/** The chip's word. */
export function mapVisibilityLabel(m: MapVisibilityMeta): 'Public' | 'Shared' | 'Private' {
  const v = m.visibility ?? 'private';
  if (v === 'public') return 'Public';
  if (v === 'shared' || v === 'campaign' || mapIsShared(m)) return 'Shared';
  return 'Private';
}
