/**
 * 0.8.366 (ohCi0atm): "the Encounter tab in the VTT doesn't remember when you select an encounter from your
 * list". The Encounter panel's roster lived in the panel: closing the panel, opening another, or leaving the table threw
 * it away. It is kept per campaign on this device (the DM's screen), as it stands after each change.
 */
export interface KeptRoster {
  monsters: unknown[];
  traps: unknown[];
  partySize?: number;
  partyLevel?: number;
  /** The saved encounter picked from the list, by name (null when the roster was built by hand). */
  loadedName?: string | null;
  /** 0.8.367 (ohCi0atm): that encounter's id, and what its own map holds (null = it has none) — "Set this encounter up". */
  loadedId?: string | null;
  loadedMap?: { mapName: string; places: number; pins: number } | null;
}

export function encounterRosterKey(campaignId: string): string {
  return `h4e-enc-roster:${campaignId}`;
}

export function readRoster(key: string | null | undefined): KeptRoster | null {
  if (!key) return null;
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return null;
    const v = JSON.parse(raw) as Partial<KeptRoster>;
    if (!v || !Array.isArray(v.monsters) || !Array.isArray(v.traps)) return null;
    return {
      monsters: v.monsters, traps: v.traps,
      partySize: typeof v.partySize === 'number' ? v.partySize : undefined,
      partyLevel: typeof v.partyLevel === 'number' ? v.partyLevel : undefined,
      loadedName: typeof v.loadedName === 'string' ? v.loadedName : null,
      loadedId: typeof v.loadedId === 'string' && v.loadedId ? v.loadedId : null,
      loadedMap: v.loadedMap && typeof v.loadedMap === 'object' && typeof (v.loadedMap as { mapName?: unknown }).mapName === 'string'
        ? { mapName: (v.loadedMap as { mapName: string }).mapName, places: Number((v.loadedMap as { places?: unknown }).places) || 0, pins: Number((v.loadedMap as { pins?: unknown }).pins) || 0 }
        : null,
    };
  } catch { return null; }
}

/** Keep the roster (an empty roster with no party set is forgotten). Storage full or blocked: not kept, nothing thrown. */
export function writeRoster(key: string | null | undefined, roster: KeptRoster): void {
  if (!key) return;
  try {
    if (!roster.monsters.length && !roster.traps.length && !roster.loadedName) { localStorage.removeItem(key); return; }
    localStorage.setItem(key, JSON.stringify(roster));
  } catch { /* storage full or blocked */ }
}
