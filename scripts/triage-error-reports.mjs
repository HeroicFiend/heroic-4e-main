/**
 * Telemetry triage — cluster auto-captured crash reports (error_reports) and
 * list open human bug reports (bug_reports). The recurring triage loop from
 * the ops runbook: run before feature work, fix the top reproducible clusters.
 *
 * Usage: node scripts/triage-error-reports.mjs [--days 30] [--top 20]
 * Auth: FIREBASE_SERVICE_ACCOUNT_KEY env JSON, else ADC (same as the other
 * admin scripts).
 */
import { requireProjectId } from './lib/site-settings.mjs';
import admin from 'firebase-admin';
import { clusterReports } from './lib/error-clusters.mjs';

const PROJECT_ID = requireProjectId('triage-error-reports');
const argDays = process.argv.indexOf('--days');
const DAYS = argDays >= 0 ? Number(process.argv[argDays + 1]) || 30 : 30;
const argTop = process.argv.indexOf('--top');
const TOP = argTop >= 0 ? Number(process.argv[argTop + 1]) || 20 : 20;

function initAdmin() {
  const keyJson = process.env.FIREBASE_SERVICE_ACCOUNT_KEY;
  if (keyJson) admin.initializeApp({ credential: admin.credential.cert(JSON.parse(keyJson)), projectId: PROJECT_ID });
  else admin.initializeApp({ credential: admin.credential.applicationDefault(), projectId: PROJECT_ID });
  return admin.firestore();
}

const db = initAdmin();
const since = new Date(Date.now() - DAYS * 24 * 3600 * 1000);

// ── error_reports (auto crash telemetry) ─────────────────────
const errSnap = await db.collection('error_reports')
  .where('timestamp', '>=', since)
  .get();

const INCLUDE_DEV = process.argv.includes('--include-dev');

// Dev-session noise (the maintainer's own localhost/Vite HMR runs) drowns real
// prod signal — excluded unless --include-dev. Clustering lives in
// lib/error-clusters.mjs, shared with the daily Discord alert.
const { clusters, devSkipped } = clusterReports(
  errSnap.docs.map((doc) => { const d = doc.data(); return { ...d, timestamp: d.timestamp?.toDate?.() ?? null }; }),
  { includeDev: INCLUDE_DEV },
);

const ranked = [...clusters.entries()].sort((a, b) => b[1].count - a[1].count);
console.log(`── error_reports: ${errSnap.size} report(s) in the last ${DAYS} day(s); ${devSkipped} dev-session report(s) ${INCLUDE_DEV ? 'included' : 'excluded (--include-dev to show)'}; ${ranked.length} cluster(s). Top ${Math.min(TOP, ranked.length)}:\n`);
for (const [sig, c] of ranked.slice(0, TOP)) {
  const latest = [...c.versions].sort().pop();
  console.log(`  ×${String(c.count).padStart(3)}  ${sig}`);
  console.log(`        versions: ${[...c.versions].sort().join(', ')} | routes: ${[...c.routes].filter(Boolean).slice(0, 4).join(' ') || '?'} | newest: ${c.newest?.toISOString().slice(0, 10) ?? '?'}`);
  if (latest && c.sample.stack) {
    console.log(`        stack: ${String(c.sample.stack).split('\n').slice(0, 2).join(' ⏎ ').slice(0, 180)}`);
  }
}

// ── bug_reports (human submissions) ──────────────────────────
const bugSnap = await db.collection('bug_reports')
  .where('status', '==', 'new')
  .get();
console.log(`\n── bug_reports: ${bugSnap.size} with status 'new':`);
for (const doc of bugSnap.docs) {
  const d = doc.data();
  const ts = d.createdAt?.toDate?.()?.toISOString().slice(0, 10) ?? '?';
  console.log(`  [${ts}] ${doc.id}: ${String(d.description ?? '').slice(0, 140).replace(/\n/g, ' ')}`);
}

process.exit(0);
