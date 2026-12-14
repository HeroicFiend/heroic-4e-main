/**
 * 0.8.363 (lane T1, the gap lane D left): one DM tab settles each zone hit.
 *
 * A creature walking into a zone (or out of one) is prompted on every DM tab that sees the move — the DM's desktop, the
 * DM's phone, a co-DM — and each tab's Apply rolled and landed the damage, so two tabs open meant two hits. The turn's
 * own zone prompts (start and end of a turn) come from a boundary one tab claims, but the once-per-turn receipt that
 * stops a second hit lived in each tab's memory, so an entry applied on one tab did not stop the end-of-turn hit on the
 * other. Now every zone hit is settled (applied or skipped) through one shared, DM-only claim document
 * (`campaigns/{id}/dmClaims/zones`) in a transaction: the first tab's claim lands, a second tab's Apply finds the claim
 * and is refused, and the other tabs drop the prompt as the claim reaches them.
 */

/** One settled zone hit. */
export interface ZoneClaim {
  /** 'apply' = the damage was rolled and landed; 'skip' = the DM waved it off. */
  a: 'apply' | 'skip';
  /** The uid of the DM-team member whose tab settled it. */
  by: string;
  /** When (ms). */
  at: number;
}
export type ZoneClaims = Record<string, ZoneClaim>;

/** Claims kept (the newest): far more than one fight's zone hits in flight; the rules cap the map at 100. */
export const ZONE_CLAIMS_KEPT = 80;

/**
 * The shared key of one zone hit: the fight (`fightSeq`, stamped at its start — the same zone and the same hero in the
 * next fight's round 1 is a new hit), then the once-per-turn receipt (utils/zoneTiming.zoneReceiptKey), or for a zone
 * with no such limit the zone, the creature, the turn and the moment. No `/` (a Firestore map key is fine with the rest).
 */
export function zoneClaimKey(fightSeq: number | null | undefined, receiptKey: string | null | undefined,
  fallback: { zoneId: string; tokenId: string; turnKey: string; moment: string }): string {
  const base = receiptKey || `${fallback.zoneId}|${fallback.tokenId}|${fallback.turnKey}|${fallback.moment}`;
  return `f${fightSeq ?? 0}|${base}`.replace(/\//g, '_');
}

/**
 * The claim document after this tab settles `key`, or null when a claim for it is already there (another tab — or this
 * one — settled it first). Keeps the newest ZONE_CLAIMS_KEPT.
 */
export function claimZonePatch(cur: ZoneClaims | null | undefined, key: string, claim: ZoneClaim, keep = ZONE_CLAIMS_KEPT): ZoneClaims | null {
  const claims = cur ?? {};
  if (claims[key]) return null;
  const entries = Object.entries(claims).sort((x, y) => (y[1]?.at ?? 0) - (x[1]?.at ?? 0)).slice(0, Math.max(0, keep - 1));
  return Object.fromEntries([...entries, [key, claim]]);
}
