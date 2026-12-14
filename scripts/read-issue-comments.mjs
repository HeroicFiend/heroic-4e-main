/** Read a tracker issue + its comments. Usage: node scripts/read-issue-comments.mjs <issueId> */
import { requireProjectId } from './lib/site-settings.mjs';
import admin from 'firebase-admin';

const PROJECT_ID = requireProjectId('read-issue-comments');
const keyJson = process.env.FIREBASE_SERVICE_ACCOUNT_KEY;
if (keyJson) admin.initializeApp({ credential: admin.credential.cert(JSON.parse(keyJson)), projectId: PROJECT_ID });
else admin.initializeApp({ credential: admin.credential.applicationDefault(), projectId: PROJECT_ID });
const db = admin.firestore();

const issueId = process.argv[2];
async function dump(id) {
  const doc = await db.collection('issues').doc(id).get();
  const d = doc.data();
  console.log(`[${d.type}] ${d.title} — ${d.status} — by ${d.reporterName}`);
  const comments = await db.collection('issues').doc(id).collection('comments').orderBy('createdAt', 'asc').get();
  for (const c of comments.docs) {
    const v = c.data();
    console.log(`--- ${v.authorName}${v.isAdmin ? ' [admin]' : ''} @ ${v.createdAt?.toDate?.()?.toISOString?.() ?? '?'}`);
    console.log(v.text?.slice(0, 800));
  }
}
if (issueId) await dump(issueId);
else {
  // No id: find issues with comments newer than their last admin comment
  const snap = await db.collection('issues').orderBy('updatedAt', 'desc').limit(10).get();
  for (const doc of snap.docs) {
    const comments = await db.collection('issues').doc(doc.id).collection('comments').orderBy('createdAt', 'desc').limit(1).get();
    const last = comments.docs[0]?.data();
    if (last && !last.isAdmin) {
      console.log(`\n═══ ${doc.id} — latest comment is from ${last.authorName}:`);
      await dump(doc.id);
    }
  }
}
