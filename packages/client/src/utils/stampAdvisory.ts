/**
 * 0.8.353 (B-RULES4 items 2 and 6; owed from B-RULES2 item 3 / B-RULES3 item 4): what a reader shows about a saved
 * stamp (`cachedStats`) an older version derived, and the small readers the table, the lobby and the Encounter
 * Tracker take from a stamp.
 *
 * The owner's own load re-derives and writes an outdated stamp back (B-RULES2, utils/stampVersion + refreshStamp).
 * Anyone else (a DM, another player) cannot write someone else's character: their readers re-derive in memory
 * (B-RULES3, utils/viewerStamp) and, from 0.8.353, say so — "saved before the current rules; the owner's next save
 * updates it" — so a number that differs from the owner's sheet is explained rather than silent.
 */
import { stampIsOutdated } from './stampVersion.js';

export const FOREIGN_STAMP_ADVISORY = "Saved before the current rules; the owner's next save updates it.";
export const FOREIGN_STAMP_REDERIVED =
  "Saved before the current rules — the numbers here are worked out again for today's rules; the owner's next save updates the saved ones.";

/**
 * The advisory a viewer who does NOT own the character sees for an outdated saved stamp; null for the owner (their load
 * rewrites it), for a current stamp, for no stamp, and when the viewer is unknown (signed out reads none of this).
 * `rederived` = an in-memory derivation has replaced the saved numbers on this screen.
 */
export function foreignStampAdvisory(
  savedStamp: unknown,
  ownerUid: string | null | undefined,
  viewerUid: string | null | undefined,
  rederived = false,
  current?: string | null,
): string | null {
  if (!viewerUid || !ownerUid || ownerUid === viewerUid) return null;
  if (!stampIsOutdated(savedStamp, current === undefined ? undefined : current)) return null;
  return rederived ? FOREIGN_STAMP_REDERIVED : FOREIGN_STAMP_ADVISORY;
}

/** Initiative for token stamping / the lobby: the stamp's number, else Dex mod + half level (pre-stamp saves). */
export function initiativeFromStamp(
  cs: { initiative?: number; abilities?: Record<string, number> } | null | undefined,
  level: number | null | undefined,
): number | null {
  if (typeof cs?.initiative === 'number') return cs.initiative;
  if (cs?.abilities) return Math.floor(((cs.abilities.Dex ?? 10) - 10) / 2) + Math.floor((level ?? 1) / 2);
  return null;
}

export interface TrackerPcNumbers {
  maxHp: number; initiative: number; surges: number; surgeValue: number;
  ac: number | null; fortitude: number | null; reflex: number | null; will: number | null;
}

/** The Encounter Tracker's own-character row numbers from a stamp (0 / null where the stamp has none). */
export function trackerNumbersFromStamp(cs: {
  maxHp?: number; initiative?: number; surgesPerDay?: number; surgeValue?: number;
  defenses?: { ac?: number; fortitude?: number; reflex?: number; will?: number };
} | null | undefined): TrackerPcNumbers {
  return {
    maxHp: cs?.maxHp ?? 0,
    initiative: cs?.initiative ?? 0,
    surges: cs?.surgesPerDay ?? 0,
    surgeValue: cs?.surgeValue ?? 0,
    ac: cs?.defenses?.ac ?? null,
    fortitude: cs?.defenses?.fortitude ?? null,
    reflex: cs?.defenses?.reflex ?? null,
    will: cs?.defenses?.will ?? null,
  };
}
