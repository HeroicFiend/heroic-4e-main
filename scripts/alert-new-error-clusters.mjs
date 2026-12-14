#!/usr/bin/env node
/**
 * Crash digest: hear about NEW error clusters without opening Firestore. A blank-table crash once sat in
 * error_reports for hours (15 captures) before anyone looked.
 *
 * Reads error_reports (read-only) over a lookback window, clusters them with the SAME signatures as
 * scripts/triage-error-reports.mjs (scripts/lib/error-clusters.mjs), and posts the clusters whose first report
 * falls inside the last --hours to a Discord webhook. Nothing new → no post (unless --always).
 *
 * Usage: node scripts/alert-new-error-clusters.mjs [--hours 24] [--lookback-days 30] [--dry-run] [--always]
 * Env:
 *   DISCORD_ALERT_WEBHOOK          the channel webhook; absent → the message is printed, not posted
 *   FIREBASE_SERVICE_ACCOUNT_KEY   service-account JSON with Firestore read (roles/datastore.viewer);
 *                                  absent → application-default credentials locally, a quiet no-op in CI
 * Run by hand from a maintainer's machine. It is deliberately not a GitHub workflow: that would mean keeping a key
 * that can read user data in the repository's settings. The live alert is the Cloud Function
 * (functions/crashAlert.js), which needs no such key.
 */
import { requireProjectId } from './lib/site-settings.mjs';
import { clusterReports, newClustersSince, formatAlert } from './lib/error-clusters.mjs';

const PROJECT_ID = requireProjectId('alert-new-error-clusters');
const numArg = (name, dflt) => {
  const i = process.argv.indexOf(name);
  const n = i >= 0 ? Number(process.argv[i + 1]) : NaN;
  return Number.isFinite(n) && n > 0 ? n : dflt;
};
const HOURS = numArg('--hours', 24);
const LOOKBACK_DAYS = numArg('--lookback-days', 30);
const DRY = process.argv.includes('--dry-run');
const ALWAYS = process.argv.includes('--always');

async function main() {
  const webhook = (process.env.DISCORD_ALERT_WEBHOOK ?? '').trim();
  const keyJson = (process.env.FIREBASE_SERVICE_ACCOUNT_KEY ?? '').trim();
  if (process.env.CI && !keyJson) {
    console.log('[crash-alert] FIREBASE_SERVICE_ACCOUNT_KEY is not set — crash alerting is off, nothing to do.');
    return 0;
  }
  const admin = (await import('firebase-admin')).default;
  admin.initializeApp({
    credential: keyJson ? admin.credential.cert(JSON.parse(keyJson)) : admin.credential.applicationDefault(),
    projectId: PROJECT_ID,
  });
  const db = admin.firestore();

  const now = Date.now();
  const since = new Date(now - HOURS * 3600 * 1000);
  const snap = await db.collection('error_reports')
    .where('timestamp', '>=', new Date(now - LOOKBACK_DAYS * 24 * 3600 * 1000))
    .get();
  const reports = snap.docs.map((doc) => { const d = doc.data(); return { ...d, timestamp: d.timestamp?.toDate?.() ?? null }; });
  const { clusters, devSkipped } = clusterReports(reports);
  const fresh = newClustersSince(clusters, since);
  const recent = reports.filter((r) => r.timestamp && r.timestamp >= since).length;
  console.log(`[crash-alert] ${snap.size} report(s) in ${LOOKBACK_DAYS} d (${devSkipped} dev skipped), ${clusters.size} cluster(s); `
    + `${fresh.length} new in the last ${HOURS} h; ${recent} report(s) in that window.`);

  if (!fresh.length && !ALWAYS) return 0;
  const message = fresh.length
    ? formatAlert(fresh, { hours: HOURS, totalReports: recent })
    : `**Heroic 4e — no new error clusters in the last ${HOURS} h** (${recent} report${recent === 1 ? '' : 's'} in known clusters).`;

  if (DRY || !webhook) {
    console.log(`${webhook ? '[dry run] ' : '[no DISCORD_ALERT_WEBHOOK — printing] '}\n${message}`);
    return 0;
  }
  const res = await fetch(webhook, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    // No pings: the channel is the alert.
    body: JSON.stringify({ content: message, allowed_mentions: { parse: [] } }),
  });
  if (!res.ok) {
    console.error(`[crash-alert] Discord answered ${res.status}: ${(await res.text()).slice(0, 200)}`);
    return 1;
  }
  console.log(`[crash-alert] posted ${fresh.length} new cluster(s).`);
  return 0;
}

main().then(
  (code) => process.exit(code),
  (err) => { console.error('[crash-alert] failed:', err?.message ?? err); process.exit(1); },
);
