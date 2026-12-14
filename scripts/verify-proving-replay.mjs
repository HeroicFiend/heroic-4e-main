/**
 * Replay-verify one Proving Grounds run's engine record — READ-ONLY.
 *
 * Runs the very function the submit route uses (routes/proving.ts
 * `replayVerify`) against a run's published `engine/setup`, `engine/state`
 * and `engine/events/batches/*`, and prints the verdict next to what the
 * host recorded in `proving.result`. Nothing is written: this is the admin
 * vetting tool for an entry that landed unverified, and the dry run before
 * an API deploy that changes the engine.
 *
 * Usage: node scripts/verify-proving-replay.mjs <campaignId> [--events]
 * Auth: ADC / service account (project FIREBASE_PROJECT_ID, from the environment or scripts/lib/site-settings.mjs).
 */
import { requireProjectId } from './lib/site-settings.mjs';
import './lib/ensure-tsx.mjs';
import admin from 'firebase-admin';

const PROJECT_ID = requireProjectId('verify-proving-replay');
admin.initializeApp({ projectId: PROJECT_ID });
const db = admin.firestore();

const id = process.argv[2];
if (!id) { console.error('usage: node scripts/verify-proving-replay.mjs <campaignId> [--events]'); process.exit(2); }
const showEvents = process.argv.includes('--events');

const { replayVerify } = await import('../packages/server/src/routes/proving.ts');

const campSnap = await db.collection('campaigns').doc(id).get();
if (!campSnap.exists) { console.error(`no campaign ${id}`); process.exit(2); }
const camp = campSnap.data();
const pb = camp.proving;
if (!pb) { console.error('not a proving run'); process.exit(2); }
const members = await db.collection(`campaigns/${id}/members`).get();
const cloneIds = members.docs.map(d => (d.data().characterIds ?? [])[0]).filter(Boolean);

const t0 = Date.now();
const verdict = await replayVerify(db, id, pb, cloneIds);
const ms = Date.now() - t0;

if (showEvents) {
  const batches = await db.collection(`campaigns/${id}/engine/events/batches`).orderBy(admin.firestore.FieldPath.documentId()).get();
  let n = 0, bytes = 0;
  for (const d of batches.docs) { const j = d.data().json ?? ''; bytes += j.length; n += JSON.parse(j).length; }
  console.log(`events: ${n} in ${batches.size} batches (${Math.round(bytes / 1024)} KB)`);
}
console.log(JSON.stringify({
  run: id, mode: pb.mode, tier: pb.tier, level: pb.level, partySize: pb.partySize, state: pb.state,
  recorded: pb.result, engineRooms: pb.engineRooms ?? null, cloneIds,
  verdict, replayMs: ms,
}, null, 2));
process.exit(verdict.status === 'verified' ? 0 : verdict.status === 'unavailable' ? 3 : 1);
