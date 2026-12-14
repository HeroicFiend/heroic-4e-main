/**
 * Resolve a tracker issue: post an admin comment FIRST, then flip status to
 * 'resolved'. Comment-before-status-flip matches the Discord mirror flow so the
 * notice attaches to the report instead of becoming a detached message.
 *
 * Usage:
 *   node scripts/resolve-issue.mjs <issueId> <version> <commentFile> <authorUid> <authorName> [resolution]
 * Auth: ADC / service account (same as the other admin scripts).
 */
import { requireProjectId } from './lib/site-settings.mjs';
import admin from 'firebase-admin';
import { readFileSync } from 'node:fs';

const PROJECT_ID = requireProjectId('resolve-issue');
const [issueId, version, commentFile, authorUid, authorName, resolutionArg] = process.argv.slice(2);

if (!issueId || !version || !commentFile || !authorUid || !authorName) {
  console.error('Usage: node scripts/resolve-issue.mjs <issueId> <version> <commentFile> <authorUid> <authorName> [resolution]');
  process.exit(1);
}
const text = readFileSync(commentFile, 'utf8').trim();
const resolution = resolutionArg || text;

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

// 1. Comment first (isAdmin so the Discord mirror handles it as an admin reply).
const commentRef = await issueRef.collection('comments').add({
  authorUid, authorName, isAdmin: true, text, screenshots: [],
  createdAt: FieldValue.serverTimestamp(),
});
console.log('Comment posted as', JSON.stringify(authorName), '->', commentRef.id);

// 2. Flip status to resolved (after a pause: see Pacing above).
await pace();
await issueRef.update({
  status: 'resolved',
  resolution,
  resolvedInVersion: version,
  updatedAt: FieldValue.serverTimestamp(),
});
console.log('Status -> resolved | resolvedInVersion:', version);
await pace();
console.log('DONE.');
process.exit(0);
