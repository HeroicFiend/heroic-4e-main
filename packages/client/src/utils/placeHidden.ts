/**
 * The DM's "place hidden from the players" choice, one for every way a creature goes on the table: the Add to the map
 * window and the Encounter panel's Place on Map / Start Encounter (0.8.366, DQ84dGWq — the encounter path
 * had no such choice and put every creature in plain view). Remembered per campaign on this device; a DM who never chose
 * places hidden (0.8.363, Discord Dec 1).
 */

/** The storage key for one campaign's choice. */
export function placeHiddenKey(campaignId: string): string {
  return `h4e-place-hidden:${campaignId}`;
}

/** The remembered choice (true when none is remembered or storage is blocked). No key = not remembered: false. */
export function readPlaceHidden(key: string | null | undefined): boolean {
  if (!key) return false;
  try { const v = localStorage.getItem(key); return v == null ? true : v === '1'; } catch { return true; }
}

export function writePlaceHidden(key: string | null | undefined, on: boolean): void {
  if (!key) return;
  try { localStorage.setItem(key, on ? '1' : '0'); } catch { /* private mode: this window only */ }
}

/**
 * Whether a creature placed now starts hidden: an ally never (it is the party's), else the DM's choice. A map being set
 * up ahead (the players are on another map) starts every creature hidden whatever the remembered choice, so the table
 * moving there never shows the players a prepared fight before the DM reveals it.
 */
export function placesHidden(opts: { ally?: boolean; chosen: boolean; settingUpAhead?: boolean }): boolean {
  if (opts.ally) return false;
  return opts.chosen || !!opts.settingUpAhead;
}
