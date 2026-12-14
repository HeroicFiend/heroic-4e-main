/**
 * Post an admin comment on a tracker issue WITHOUT resolving it, optionally
 * setting a non-resolved status ("needs-info" for can't-reproduce asks,
 * "acknowledged", "in-progress"). Comment posts FIRST so the Discord mirror
 * attaches it to the report (same ordering rule as resolve-issue.mjs, which
 * remains the tool for actual resolutions).
 *
 * Usage:
 *   node scripts/comment-issue.mjs <issueId> <commentFile> <authorUid> <authorName> [--status needs-info]
 * Auth: ADC / service account (same as the other admin scripts).
 */
import { requireProjectId } from './lib/site-settings.mjs';
import admin from 'firebase-admin';
import { readFileSync } from 'node:fs';

const PROJECT_ID = requireProjectId('comment-issue');
const args = process.argv.slice(2);
const statusIdx = args.indexOf('--status');
const status = statusIdx >= 0 ? args[statusIdx + 1] : null;
if (statusIdx >= 0) args.splice(statusIdx, 2);
const [issueId, commentFile, authorUid, authorName] = args;

// 'closed' (0.8.361): a report that turned out not to be a bug — closed with the reason, not "resolved in a version".
const VALID_STATUSES = new Set(['reported', 'acknowledged', 'needs-info', 'in-progress', 'closed']);
if (!issueId || !commentFile || !authorUid || !authorName) {
  console.error('Usage: node scripts/comment-issue.mjs <issueId> <commentFile> <authorUid> <authorName> [--status needs-info]');
  process.exit(1);
}
if (status && !VALID_STATUSES.has(status)) {
  console.error(`--status must be one of: ${[...VALID_STATUSES].join(', ')} (resolving? use resolve-issue.mjs)`);
  process.exit(1);
}
const text = readFileSync(commentFile, 'utf8').trim();

// Pacing (0.8.357): the comment and the status flip are two edits of the ticket's one Discord message, made by two
// function instances; Discord allows a webhook about five requests in two seconds. A release that resolved thirty
// tickets back to back ran every instance into the limit, and a rate-limited edit used to be re-posted as a new
// message. The function no longer does that — and this script no longer sets it up: a pause between its two writes
// and one before it exits, so a loop over many tickets stays under the limit. TRACKER_PACE_MS=0 turns it off.
const PACE_MS = Math.max(0, Number(process.env.TRACKER_PACE_MS ?? 1500) || 0);
const pace = () => new Promise((r) => setTimeout(r, PACE_MS));

function initAdmin() {
  const keyJson = process.env.FIREBASE_SERVICE_ACCOUNT_KEY;
  if (keyJson) admin.initializeApp({ credential: admin.credential.cert(JSON.parse(keyJson)), projectId: PROJECT_ID });
  else admin.initializeApp({ credential: admin.credential.applicationDefault(), projectId: PROJECT_ID });
  return admin.firestore();
}

const db = initAdmin();
const FieldValue = admin.firestore.FieldValue;
const issueRef = db.collection('issues').doc(issueId);
const snap = await issueRef.get();
if (!snap.exists) { console.error('Issue not found:', issueId); process.exit(1); }
const cur = snap.data() || {};
console.log('Issue:', JSON.stringify(cur.title), '| reporter:', cur.reporterName, '| status:', cur.status);

const commentRef = await issueRef.collection('comments').add({
  authorUid, authorName, isAdmin: true, text, screenshots: [],
  createdAt: FieldValue.serverTimestamp(),
});
console.log('Comment posted as', JSON.stringify(authorName), '->', commentRef.id);

await pace();
if (status && status !== cur.status) {
  await issueRef.update({ status, updatedAt: FieldValue.serverTimestamp() });
  console.log('Status ->', status);
} else {
  await issueRef.update({ updatedAt: FieldValue.serverTimestamp() });
}
await pace();
console.log('DONE.');
process.exit(0);
