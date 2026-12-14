/**
 * Change a user's username CAPITALIZATION (case-only).
 *
 * A case-only edit leaves the usernames/{lowercase} uniqueness index unchanged,
 * so this touches ONLY users/{uid}.username + displayName. It REFUSES anything
 * that isn't a pure case change — a real rename must go through the normal
 * claimUsername flow (which updates the index + checks uniqueness).
 *
 * Usage:
 *   node scripts/set-username-case.mjs <uid> <NewCasing>
 * Auth: FIREBASE_SERVICE_ACCOUNT_KEY env JSON, else Application Default
 *   Credentials (gcloud auth application-default login) — same as the other
 *   admin scripts (character-integrity-scan.mjs).
 */
import { requireProjectId } from './lib/site-settings.mjs';
import admin from 'firebase-admin';

const PROJECT_ID = requireProjectId('set-username-case');
const [uid, newName] = process.argv.slice(2);

if (!uid || !newName) {
  console.error('Usage: node scripts/set-username-case.mjs <uid> <NewCasing>');
  process.exit(1);
}

function initAdmin() {
  const keyJson = process.env.FIREBASE_SERVICE_ACCOUNT_KEY;
  if (keyJson) admin.initializeApp({ credential: admin.credential.cert(JSON.parse(keyJson)), projectId: PROJECT_ID });
  else admin.initializeApp({ credential: admin.credential.applicationDefault(), projectId: PROJECT_ID });
  return admin.firestore();
}

const db = initAdmin();
const ref = db.collection('users').doc(uid);
const snap = await ref.get();
if (!snap.exists) { console.error('User not found:', uid); process.exit(1); }

const cur = snap.data() || {};
console.log('BEFORE: username=', JSON.stringify(cur.username), '| displayName=', JSON.stringify(cur.displayName));

if (String(cur.username || '').toLowerCase() !== newName.toLowerCase()) {
  console.error(`ABORT: "${newName}" is not a case-only change of "${cur.username}". A real rename must go through claimUsername (index + uniqueness check).`);
  process.exit(1);
}
if (cur.username === newName) {
  console.log('No change needed — already exactly', JSON.stringify(newName));
  process.exit(0);
}

await ref.update({ username: newName, displayName: newName });
const after = (await ref.get()).data() || {};
console.log('AFTER:  username=', JSON.stringify(after.username), '| displayName=', JSON.stringify(after.displayName));
console.log('DONE.');
process.exit(0);
