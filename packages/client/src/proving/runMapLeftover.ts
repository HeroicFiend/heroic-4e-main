/**
 * Which of a player's maps is the leftover of a practice run that no longer exists — the test itself, with no
 * Firestore in it (proving/runMapSweep.ts reads the maps and deletes; tests/unit/run-map-leftover.test.ts).
 */
export const RUN_MAP_TAG = 'Proving Grounds';
/** A run lives 14 days (RUN_TTL_MS); a day more for the TTL sweep, which is not prompt. */
export const RUN_MAP_MIN_AGE_MS = 15 * 24 * 60 * 60 * 1000;
const RUN_NAME = /^(?:Proving Grounds — |Gauntlet )/;

export interface RunMapMeta { name?: unknown; tags?: unknown; updatedAt?: unknown; createdAt?: unknown }

/** Is this map of the player's a leftover of a run that no longer exists? Every condition must hold. */
export function isLeftoverRunMap(id: string, meta: RunMapMeta | null | undefined, namedByCampaigns: ReadonlySet<string>, now: number): boolean {
  if (!meta) return false;
  if (!Array.isArray(meta.tags) || !meta.tags.includes(RUN_MAP_TAG)) return false;
  if (typeof meta.name !== 'string' || !RUN_NAME.test(meta.name)) return false;
  const written = Math.max(Number(meta.updatedAt) || 0, Number(meta.createdAt) || 0);
  if (!(written > 0) || now - written < RUN_MAP_MIN_AGE_MS) return false;
  return !namedByCampaigns.has(id);
}
