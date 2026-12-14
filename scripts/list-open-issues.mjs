/** List recent tracker issues + quick bug_reports. Read-only triage helper. */
import { requireProjectId } from './lib/site-settings.mjs';
import admin from 'firebase-admin';

const PROJECT_ID = requireProjectId('list-open-issues');
const keyJson = process.env.FIREBASE_SERVICE_ACCOUNT_KEY;
if (keyJson) admin.initializeApp({ credential: admin.credential.cert(JSON.parse(keyJson)), projectId: PROJECT_ID });
else admin.initializeApp({ credential: admin.credential.applicationDefault(), projectId: PROJECT_ID });
const db = admin.firestore();

console.log('══════ issues (tracker) ══════');
const issues = await db.collection('issues').orderBy('createdAt', 'desc').limit(8).get();
for (const doc of issues.docs) {
  const d = doc.data();
  const created = d.createdAt?.toDate?.()?.toISOString?.() ?? '?';
  console.log('────────────────────────────────────');
  console.log(`id: ${doc.id}`);
  console.log(`[${d.type ?? '?'}] ${d.title} — status:${d.status} — by ${d.reporterName ?? '?'} — ${created}`);
  console.log((d.description ?? '').slice(0, 700));
}

console.log('\n══════ bug_reports (quick modal) ══════');
const bugs = await db.collection('bug_reports').orderBy('createdAt', 'desc').limit(8).get();
for (const doc of bugs.docs) {
  const d = doc.data();
  const created = d.createdAt?.toDate?.()?.toISOString?.() ?? '?';
  console.log('────────────────────────────────────');
  console.log(`id: ${doc.id} — status:${d.status} — ${created}`);
  console.log(`url: ${d.url}`);
  console.log((d.description ?? '').slice(0, 700));
}
