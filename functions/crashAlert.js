/**
 * Crash alerting (everything-release O-OPS, Nov 2026): every new error_reports document is folded into its
 * cluster (ops_error_clusters/{key}); a cluster seen for the first time in 7 days, or one passing 5 reports in an
 * hour, posts once to a private Discord channel — at most one post per cluster per 6 hours. The decisions are in
 * crashAlertCore.js (pure, unit-tested); this file is the Firestore and webhook plumbing.
 *
 * The digest (scripts/alert-new-error-clusters.mjs) is a summary a maintainer runs by hand from their own machine, a
 * look back over the last day or more; this is the live wire.
 *
 * Secret: CRASH_ALERT_WEBHOOK_URL (Secret Manager, via `firebase functions:secrets:set CRASH_ALERT_WEBHOOK_URL`).
 * Without a value the trigger still keeps the cluster state and logs what it would have posted.
 *
 * Flood guard: all clusters together post at most FLOOD_MAX_POSTS times an hour (crashAlertCore.js, the overall
 * gate); then one "alerts paused" notice, then nothing until the hour is up, and no lookback reads meanwhile.
 *
 * Private by design: the post carries the scrubbed message (urls, emails and ids removed), the source, the route
 * PATTERN, counts and versions — never a uid, a full URL or a stack.
 *
 * The admin app is initialised by index.js. ES imports are evaluated before index.js's body runs, so this module
 * takes its Firestore handle inside the handler.
 */
import { onDocumentCreated } from 'firebase-functions/v2/firestore';
import { defineSecret } from 'firebase-functions/params';
import { getFirestore } from 'firebase-admin/firestore';
import { site } from './site.js';
import {
  NEW_AFTER_MS, clusterKey, floodPaused, formatCrashAlert, formatFloodNotice, gateCrashAlert, isDevReport,
  isPolicyReport, planCrashAlert, seenWithin, signature,
} from './crashAlertCore.js';

const CRASH_ALERT_WEBHOOK_URL = defineSecret('CRASH_ALERT_WEBHOOK_URL');
/** The lookback read for "seen before" is bounded: a week of reports has been ~40 (Oct 2026). */
const LOOKBACK_LIMIT = 500;

function tsMs(v) {
  if (!v) return null;
  if (typeof v.toMillis === 'function') return v.toMillis();
  if (v instanceof Date) return v.getTime();
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

export const onErrorReportCreated = onDocumentCreated(
  { document: 'error_reports/{reportId}', secrets: [CRASH_ALERT_WEBHOOK_URL], retry: false },
  async (event) => {
    const report = event.data?.data();
    // Strict-policy trial rows are triage data, not crashes (crashAlertCore.js isPolicyReport says why).
    if (!report || report.type !== 'auto' || isDevReport(report) || isPolicyReport(report)) return;
    const db = getFirestore();
    // serverTimestamp() has resolved by the time the trigger runs; the event time is the fallback.
    const evMs = Date.parse(event.time ?? '');
    const now = tsMs(report.timestamp) ?? (Number.isFinite(evMs) ? evMs : Date.now());
    const sig = signature(report.message, report.source);
    const ref = db.collection('ops_error_clusters').doc(clusterKey(sig));

    // "Seen before" from error_reports itself, asked only when the cluster has no fresh state (the first week after
    // deploy, or a cluster quiet for a week) — so clusters that predate this function are not announced as new.
    const gateRef = db.collection('ops_crash_alert').doc('gate');
    const [prevSnap, gateSnap] = await Promise.all([ref.get(), gateRef.get().catch(() => null)]);
    const prevData = prevSnap.exists ? prevSnap.data() : null;
    // While the overall gate is paused nothing can post, so the lookback is not worth its reads: the cluster is
    // recorded as seen (it will not be announced as new later either).
    const paused = floodPaused(gateSnap?.exists ? gateSnap.data() : null, now);
    let seenBefore = paused;
    if (!paused && (!prevData || !(now - (prevData.lastSeen ?? 0) <= NEW_AFTER_MS))) {
      try {
        const snap = await db.collection('error_reports')
          .where('timestamp', '>=', new Date(now - NEW_AFTER_MS))
          .orderBy('timestamp', 'desc')
          .limit(LOOKBACK_LIMIT)
          .get();
        const others = snap.docs
          .filter((d) => d.id !== event.params.reportId)
          .map((d) => { const x = d.data(); return { ...x, timestamp: tsMs(x.timestamp) }; });
        seenBefore = seenWithin(others, sig, now);
      } catch (e) {
        // Without the lookback, say nothing rather than call an old cluster new.
        console.warn('crash-alert: lookback failed — treating the cluster as seen', String(e).slice(0, 200));
        seenBefore = true;
      }
    }

    // The post is CLAIMED inside the transaction (lastAlertAt), so two reports landing together post once. A post
    // also takes a place in the overall gate (ops_crash_alert/gate) in the same transaction; the gate is read only
    // when there is something to post, so ordinary reports do not contend on it.
    let gated = null;
    await db.runTransaction(async (tx) => {
      const snap = await tx.get(ref);
      const prev = snap.exists ? snap.data() : null;
      const plan = planCrashAlert(prev, report, now, { seenBefore });
      const gateNow = plan.post ? await tx.get(gateRef) : null;
      gated = gateCrashAlert(gateNow?.exists ? gateNow.data() : null, plan, prev, now);
      tx.set(ref, gated.next);
      if (gated.gate) tx.set(gateRef, gated.gate);
    });
    if (!gated?.send) return;

    const content = gated.send === 'paused'
      ? formatFloodNotice(gated.gate)
      : formatCrashAlert(gated.next, gated.post);
    const url = (CRASH_ALERT_WEBHOOK_URL.value() ?? '').trim();
    if (!url) {
      console.log(`crash-alert (no CRASH_ALERT_WEBHOOK_URL — not posted):\n${content}`);
      return;
    }
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        // No pings: the channel is the alert.
        body: JSON.stringify({ username: `${site().name} Crashes`, content, allowed_mentions: { parse: [] } }),
      });
      if (!res.ok) console.error(`crash-alert: Discord answered ${res.status}: ${(await res.text()).slice(0, 200)}`);
      // 0.8.351: say so when it went out — `gcloud functions logs read onErrorReportCreated` then shows the post.
      else console.log('crash-alert: posted', { reason: gated.post?.reason ?? 'paused', cluster: ref.id, status: res.status });
    } catch (e) {
      console.error('crash-alert: post failed', String(e).slice(0, 200));
    }
  },
);
