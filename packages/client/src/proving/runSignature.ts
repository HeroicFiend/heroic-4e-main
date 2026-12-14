/**
 * provingRunSignature — the run's CONTENT, for "did anything change while I
 * was preparing?" comparisons.
 *
 * `start()` (and the late-join seat) snapshot the campaign's `proving` block
 * at entry and re-compare it at precommit, after a chain of awaits that for a
 * two-seat party runs tens of seconds. That comparison is meant to catch the
 * party or the run changing under the host — but `proving.hostLease` is not
 * content: it is the host's own liveness bookkeeping, rewritten every
 * PROVING_LEASE_BEAT_MS (20s) by the very tab that is preparing
 * (VttPage.vue provingLeaseBeat → useProvingRun.writeHostLease →
 * patchProving({ hostLease: { clientId, ts: serverTimestamp() } })), and it
 * lands twice per beat in a latency-compensated client (once locally with a
 * null ts, again on the server ack). Serialising it into the signature made
 * the host fail its own precommit check on its own heartbeat whenever
 * preparation outlived a beat.
 *
 * So the signature omits `hostLease` and NOTHING else. Host liveness is still
 * guarded, live and separately, by the `!deps.isHost()` / `!deps.hasLease()`
 * clauses that sit beside this comparison — a genuine handover to a different
 * clientId is caught there, not here.
 *
 * And the comparison is on the run's VALUES, never on the order Firestore
 * happens to hand the map back in. A block read from the local, latency-
 * compensated cache carries the keys in the order the client wrote them; the
 * same block re-read after the server ack carries them in another order
 * entirely — measured on a fresh practice run (2026-09-18, a solo Start that
 * took 110s in a headless browser): the block arrived first as
 * `{"mapId":…,"spawnCells":…}`, then as `{"secret":null,"state":"lobby",…}`,
 * then as `{"partySize":1,"startedAt":null,"rooms":…}`, three orders for one
 * unchanged run. A plain `JSON.stringify` reads each of those as a different
 * run, so `start()` threw 'the run changed while preparing' before writing
 * anything and the lobby simply sat there — on the very first Start of a
 * freshly created run, which is every solo delve. The keys are sorted here, so
 * only a CHANGED VALUE moves the signature.
 *
 * Pure: no Vue, no Firestore, no side effects.
 */
import type { ProvingBlock } from '@heroic4e/shared/proving/runTypes.js';

/** The same value with every object's keys in one order — arrays keep theirs, which is content. */
function stableKeys(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stableKeys);
  if (value && typeof value === 'object') {
    const src = value as Record<string, unknown>;
    const out: Record<string, unknown> = {};
    for (const k of Object.keys(src).sort()) out[k] = stableKeys(src[k]);
    return out;
  }
  return value;
}

export function provingRunSignature(pb: ProvingBlock | null | undefined): string {
  if (!pb || typeof pb !== 'object') return JSON.stringify(pb ?? null);
  const { hostLease: _hostLease, ...content } = pb as ProvingBlock & Record<string, unknown>;
  return JSON.stringify(stableKeys(content));
}
