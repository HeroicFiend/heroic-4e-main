/**
 * Batch tracker triage: for each manifest entry, post an admin comment FIRST
 * (isAdmin:true so the Discord mirror attaches it), then optionally flip to
 * resolved. Mirrors scripts/resolve-issue.mjs field conventions exactly.
 * Usage: node batch-triage.mjs <manifest.json> [--dry-run]
 */
import { requireProjectId } from './lib/site-settings.mjs';
import admin from 'firebase-admin';
import { readFileSync } from 'node:fs';
import { siteOwnerUid } from './lib/site-owner.mjs';

const PROJECT_ID = requireProjectId('batch-triage');
const AUTHOR_NAME = 'HeroicFiend';
const [manifestPath, flag] = process.argv.slice(2);
const dry = flag === '--dry-run';
const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));

admin.initializeApp({ credential: admin.credential.applicationDefault(), projectId: PROJECT_ID });
const db = admin.firestore();
// Comments are written in the site owner's name: the id comes from meta/site (scripts/lib/site-owner.mjs).
const AUTHOR_UID = await siteOwnerUid(db);
const FieldValue = admin.firestore.FieldValue;

for (const entry of manifest) {
  const { id, mode, text, version } = entry;
  const ref = db.collection('issues').doc(id);
  const snap = await ref.get();
  if (!snap.exists) { console.error(`SKIP ${id}: not found`); continue; }
  const cur = snap.data() || {};
  console.log(`${dry ? '[DRY] ' : ''}${id} (${mode}) "${String(cur.title).slice(0, 50)}" status=${cur.status}`);
  if (dry) continue;
  await ref.collection('comments').add({
    authorUid: AUTHOR_UID, authorName: AUTHOR_NAME, isAdmin: true, text, screenshots: [],
    createdAt: FieldValue.serverTimestamp(),
  });
  if (mode === 'resolve') {
    await ref.update({
      status: 'resolved',
      resolution: text,
      resolvedInVersion: version || '0.8.236',
      updatedAt: FieldValue.serverTimestamp(),
    });
    console.log(`  -> resolved in ${version || '0.8.236'}`);
  } else {
    await ref.update({ updatedAt: FieldValue.serverTimestamp() });
    console.log('  -> comment posted, left open');
  }
}
console.log('DONE');
process.exit(0);
