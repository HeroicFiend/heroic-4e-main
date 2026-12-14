/**
 * Proving Grounds telemetry — friction breadcrumbs for the shakedown.
 *
 * Where do players actually struggle: movement rejects, gate refusals,
 * trap outcomes, challenge rolls, stalemate escalations, verify
 * rejections, run endings. Every event carries the run context (runId,
 * seed, tier, room, round) so a cluster points at a reproducible delve.
 *
 * Writes to `provingTelemetry` (create-only for signed-in users; read is
 * admin-SDK only — scripts/proving-telemetry-digest.mjs). Session-capped
 * per event key so a stuck loop can't flood the collection, and wrapped
 * so telemetry can NEVER break play. Follows the error_reports pattern
 * (main.ts) — analytics are in-taste; this is the bug-hunting channel.
 */

import { addDoc, collection, serverTimestamp } from 'firebase/firestore';
import { getDb } from '../firebase.js';

let ctxFn: (() => Record<string, unknown>) | null = null;

/** VttPage installs this once per proving run; every event inherits it. */
export function setProvingTelemetryContext(fn: (() => Record<string, unknown>) | null): void {
  ctxFn = fn;
}

const counts = new Map<string, number>();
const CAP_PER_EVENT = 40;

declare const __APP_VERSION__: string | undefined;

export function provingTrack(event: string, data: Record<string, unknown> = {}): void {
  try {
    const n = (counts.get(event) ?? 0) + 1;
    counts.set(event, n);
    if (n > CAP_PER_EVENT) return;
    const db = getDb();
    if (!db) return;
    void addDoc(collection(db, 'provingTelemetry'), {
      event,
      ...data,
      ...(ctxFn?.() ?? {}),
      appVersion: typeof __APP_VERSION__ !== 'undefined' ? __APP_VERSION__ : 'dev',
      ts: serverTimestamp(),
    }).catch(() => { /* offline / rules lag — breadcrumbs are best-effort */ });
  } catch { /* telemetry never breaks play */ }
}
