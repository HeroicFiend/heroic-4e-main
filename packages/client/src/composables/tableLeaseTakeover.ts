/**
 * 0.8.353 (lane V-PERM-C, plan decision 7, second half): any DM of the campaign may take over a table's "Run with the
 * engine" whose host lease has LAPSED; a live host keeps it.
 *
 * V-TABLE-B (0.8.351) made every DM's tab a host candidate: a tab that sees a foreign lease go 45 s without a beat
 * writes its own lease (`writeTableLease`, a plain update). That write could not tell "the host is dead" from "the host's
 * beat landed a moment ago": a host whose tab stalled past the window (a laptop lid, a long GC) and beat again just
 * before the co-DM's write lost the run to it, and two DM tabs that both saw the lapse both wrote — last writer won, and
 * for one beat both believed they held it. The takeover is now a transaction that writes only when the lease is still
 * the very one this tab watched lapse (same holder, same server timestamp); a fresh beat or another tab's takeover in
 * between refuses it, and the tab goes back to watching.
 *
 * What a co-DM may write while hosting is exactly what the owner's hosting tab writes (see the lane report's list):
 * the rules' `writesTableEngineOnly` (the run block + a server-clock updatedAt), engine/*, intents (handled), tokens,
 * the encounter doc, mapRuntime, combatLog, and — since this release's `isDmOfLiveCampaign` arm — every character live
 * doc the owner's tab may write.
 */
import { doc, runTransaction, serverTimestamp } from 'firebase/firestore';
import { getDb } from '../firebase.js';

export interface ObservedLease { clientId: string; tsMs: number | null }

function tsMillis(ts: unknown): number | null {
  const t = ts as { toMillis?: () => number } | null | undefined;
  return typeof t?.toMillis === 'function' ? t.toMillis() : null;
}

/**
 * Whether this tab may write its lease over what the run block holds now. Pure.
 *  - no run, or a run that is not active: no;
 *  - no lease, or this tab's own lease: yes (a heartbeat);
 *  - a foreign lease: only the one this tab watched lapse — same holder and the same server timestamp.
 */
export function leaseTakeoverAllowed(
  current: { state?: unknown; hostLease?: { clientId?: unknown; ts?: unknown } | null } | null | undefined,
  observed: ObservedLease | null,
  myClientId: string,
): boolean {
  if (!current || current.state !== 'active') return false;
  const lease = current.hostLease;
  if (!lease || typeof lease.clientId !== 'string') return true;
  if (lease.clientId === myClientId) return true;
  if (!observed || observed.clientId !== lease.clientId) return false;
  return tsMillis(lease.ts) === observed.tsMs;
}

/** Take over a lapsed table lease in one transaction (see leaseTakeoverAllowed). Resolves whether this tab now holds it. */
export async function takeTableLease(campaignId: string, myClientId: string, observed: ObservedLease | null): Promise<boolean> {
  const ref = doc(getDb(), 'campaigns', campaignId);
  return runTransaction(getDb(), async (tx) => {
    const snap = await tx.get(ref);
    const te = (snap.exists() ? (snap.data() as { tableEngine?: { state?: unknown; hostLease?: { clientId?: unknown; ts?: unknown } | null } }).tableEngine : null) ?? null;
    if (!leaseTakeoverAllowed(te, observed, myClientId)) return false;
    tx.update(ref, { 'tableEngine.hostLease': { clientId: myClientId, ts: serverTimestamp() }, updatedAt: serverTimestamp() });
    return true;
  });
}
