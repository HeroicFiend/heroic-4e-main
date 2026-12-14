/**
 * Inspect one error cluster in full: every report whose message contains the
 * given substring — URL, version, source, user agent, full stack.
 *
 * Usage: node scripts/inspect-error-cluster.mjs "<message substring>" [--days 30]
 * Auth: FIREBASE_SERVICE_ACCOUNT_KEY env JSON, else ADC.
 */
import { requireProjectId } from './lib/site-settings.mjs';
import admin from 'firebase-admin';

const PROJECT_ID = requireProjectId('inspect-error-cluster');
const needle = process.argv[2];
if (!needle) { console.error('usage: node scripts/inspect-error-cluster.mjs "<substring>" [--days 30]'); process.exit(1); }
const argDays = process.argv.indexOf('--days');
const DAYS = argDays >= 0 ? Number(process.argv[argDays + 1]) || 30 : 30;

function initAdmin() {
  const keyJson = process.env.FIREBASE_SERVICE_ACCOUNT_KEY;
  if (keyJson) admin.initializeApp({ credential: admin.credential.cert(JSON.parse(keyJson)), projectId: PROJECT_ID });
  else admin.initializeApp({ credential: admin.credential.applicationDefault(), projectId: PROJECT_ID });
  return admin.firestore();
}

const db = initAdmin();
const since = new Date(Date.now() - DAYS * 24 * 3600 * 1000);
const snap = await db.collection('error_reports').where('timestamp', '>=', since).get();

const hits = snap.docs
  .map(d => ({ id: d.id, ...d.data() }))
  .filter(d => String(d.message ?? '').toLowerCase().includes(needle.toLowerCase()))
  .sort((a, b) => (b.timestamp?.toMillis?.() ?? 0) - (a.timestamp?.toMillis?.() ?? 0));

console.log(`${hits.length} report(s) matching "${needle}" in ${DAYS}d:\n`);
for (const h of hits) {
  console.log('────────────────────────────────────────');
  console.log(`when:    ${h.timestamp?.toDate?.()?.toISOString() ?? '?'}`);
  console.log(`version: ${h.appVersion ?? '?'}   source: ${h.source ?? '?'}`);
  console.log(`url:     ${h.url ?? '?'}`);
  console.log(`agent:   ${String(h.userAgent ?? '').slice(0, 110)}`);
  console.log(`message: ${h.message}`);
  if (h.stack) console.log(`stack:\n${String(h.stack).split('\n').slice(0, 12).join('\n')}`);
}
