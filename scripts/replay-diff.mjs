/**
 * Replay diff — a run's record vs its replay through the engine on THIS tree (Update 1, S10 D7; the tool
 * lived in scripts/qa-tmp since the 0.8.249 lesson). Prints the replay's rejections, the recorded decisions and
 * reactions, and the replay's — a record whose decisions shift is one an engine change re-judged.
 *
 *   node scripts/replay-diff.mjs <campaignId>     (admin SDK: gcloud auth application-default login)
 */
import { requireProjectId } from './lib/site-settings.mjs';
import admin from 'firebase-admin';
import { replayEvents } from '../packages/shared/dist/combat/replay.js';
admin.initializeApp({ projectId: requireProjectId('replay-diff') });
const db = admin.firestore();
const id = process.argv[2];
if (!id) { console.error('usage: node scripts/replay-diff.mjs <campaignId>'); process.exit(2); }
const setupDoc = (await db.doc(`campaigns/${id}/engine/setup`).get()).data();
const setup = JSON.parse(setupDoc.json);
const pub = (await db.doc(`campaigns/${id}/engine/state`).get()).data();
const snap = await db.collection(`campaigns/${id}/engine/events/batches`).get();
const batches = snap.docs.map(d => d.data()).sort((a, b) => (a.from ?? 0) - (b.from ?? 0));
const events = batches.flatMap(b => { try { return JSON.parse(b.json); } catch { return []; } });
const pubState = JSON.parse(pub.json);
console.log('record: schema', setupDoc.meta?.engineSchema ?? pubState.schema, 'events', events.length, 'lastSeq', pubState.lastSeq, 'rng', (pubState.rngLog ?? []).length);
const res = replayEvents(setup, events, pubState.rngLog ?? []);
console.log('replay: rejected', res.rejected.length, 'rolls', JSON.stringify(res.rolls), 'state equal', JSON.stringify(res.state) === JSON.stringify(pubState) ? 'YES' : 'NO (canonical compare on the server; see firstDiff there)');
for (const r of res.rejected.slice(0, 12)) console.log('  rejected', r.index, r.command.type, r.reasons.join(' | ').slice(0, 160));
const recDec = events.filter(e => e.body.type === 'DecisionOpened' || e.body.type === 'DecisionResolved' || (e.body.type === 'CommandExecuted' && /React|Interrupt|DeclineReaction/.test(JSON.stringify(e.body))));
console.log('--- RECORD decisions/reactions ---');
for (const e of recDec) console.log(e.seq, e.body.type, JSON.stringify(e.body).slice(0, 200));
const repEvents = res.events ?? [];
console.log('--- REPLAY decisions/reactions (', repEvents.length, 'events) ---');
for (const e of repEvents.filter(e => e.body.type === 'DecisionOpened' || e.body.type === 'DecisionResolved' || e.body.type === 'CommandRejected')) console.log(e.seq, e.body.type, JSON.stringify(e.body).slice(0, 200));
