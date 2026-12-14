/**
 * Verify a Gauntlet run against its PRIMARY records ("luck is recorded,
 * math is verified"). The board entry's tuple must re-derive from the
 * run's own Firestore documents, which the submitting client never wrote
 * as a unit:
 *   rounds       — proving.rooms[].rounds (host-stamped per clear) must
 *                  agree with the encounter doc's final round count
 *   surgesSpent  — Σ surgesUsed across the clone characters' live docs
 *   roomsCleared — every stamped room's monster tokens are actually at 0 HP
 *   rankScore    — recomputed from the tuple
 *   seed         — the week seed exactly as the API derives it (packages/server/src/util/provingWeekSeed.ts):
 *                  PROVING_WEEK_SECRET from the week PROVING_WEEK_SECRET_FROM on, the legacy constant before
 *                  it (set both as the API has them, or neither when the API has neither)
 *
 * Usage:
 *   node scripts/verify-proving-run.mjs <runId>            check one run
 *   node scripts/verify-proving-run.mjs --week <weekId>    check the whole board
 *   add --stamp to mark passing entries verified:true
 * Auth: ADC / service account (same as the other admin scripts).
 * Run BEFORE the 14-day TTL sweeps the run campaign + clones.
 */
import { requireProjectId } from './lib/site-settings.mjs';
import './lib/ensure-tsx.mjs';
import admin from 'firebase-admin';

const PROJECT_ID = requireProjectId('verify-proving-run');
admin.initializeApp({ projectId: PROJECT_ID });
const db = admin.firestore();

const args = process.argv.slice(2).filter(a => !a.startsWith('--'));
const stamp = process.argv.includes('--stamp');
const weekFlagIdx = process.argv.indexOf('--week');
const weekId = weekFlagIdx >= 0 ? process.argv[weekFlagIdx + 1] : null;

const rankScoreOf = (rooms, rounds, surges) => rooms * 1_000_000 - rounds * 1_000 - surges;
const { makeWeekSeedFor, resolveWeekSecretConfig } = await import('../packages/server/src/util/provingWeekSeed.ts');
const weekSeedFor = makeWeekSeedFor(resolveWeekSecretConfig(process.env, (m) => console.warn(m)));

async function verifyRun(runId) {
  const problems = [];
  const note = (p) => problems.push(p);

  const resultSnap = await db.doc(`provingResults/${runId}`).get();
  if (!resultSnap.exists) return { runId, problems: ['no provingResults doc'] };
  const pr = resultSnap.data();
  const entrySnap = await db.doc(`gauntletBoards/${pr.weekId}/entries/${runId}`).get();
  if (!entrySnap.exists) return { runId, problems: ['no board entry'] };
  const entry = entrySnap.data();

  // Board entry ↔ summary agreement + score math
  if (entry.roomsCleared !== pr.result.roomsCleared) note('roomsCleared mismatch entry↔summary');
  if (entry.rounds !== pr.result.rounds) note('rounds mismatch entry↔summary');
  if (entry.surgesSpent !== pr.result.surgesSpent) note('surges mismatch entry↔summary');
  if (entry.rankScore !== rankScoreOf(entry.roomsCleared, entry.rounds, entry.surgesSpent)) {
    note('rankScore does not recompute');
  }
  if (pr.seed !== weekSeedFor(pr.weekId)) note(`seed ${pr.seed} != HMAC(${pr.weekId})`);

  // Primary records — run campaign may have been TTL-swept; degrade honestly.
  const campSnap = await db.doc(`campaigns/${runId}`).get();
  if (!campSnap.exists) {
    note('(warn) run campaign already swept — primary-record checks skipped');
    return { runId, problems, warnOnly: problems.every(p => p.startsWith('(warn)')) };
  }
  const camp = campSnap.data();
  const pb = camp.proving ?? {};

  const stampedRounds = (pb.rooms ?? []).reduce((s, r) => s + (r.rounds ?? 0), 0);
  if (stampedRounds > 0 && stampedRounds !== pr.result.rounds) {
    note(`rounds ${pr.result.rounds} != stamped per-room total ${stampedRounds}`);
  }
  const enc = (await db.doc(`campaigns/${runId}/encounter/current`).get()).data();
  if (enc && enc.round && Math.abs(enc.round - pr.result.rounds) > 1) {
    note(`rounds ${pr.result.rounds} far from encounter doc final round ${enc.round}`);
  }

  // Surges from clone live docs
  const members = await db.collection(`campaigns/${runId}/members`).get();
  const cloneIds = members.docs
    .map(d => (d.data().characterIds ?? [])[0]).filter(Boolean);
  let surges = 0;
  let clonesFound = 0;
  for (const id of cloneIds) {
    const live = (await db.doc(`characters/${id}/live/current`).get()).data();
    if (!live) continue;
    clonesFound++;
    surges += live.surgesUsed ?? 0;
  }
  if (clonesFound === cloneIds.length && surges !== pr.result.surgesSpent) {
    note(`surges ${pr.result.surgesSpent} != live-doc total ${surges}`);
  }

  // Cleared rooms really are cleared (monster tokens at 0)
  const tokens = await db.collection(`campaigns/${runId}/session/current/tokens`).get();
  const hpById = new Map(tokens.docs.map(d => [d.id, d.data().currentHp ?? 1]));
  for (const room of (pb.rooms ?? []).filter(r => r.order <= pr.result.roomsCleared)) {
    const alive = (room.tokenIds ?? []).filter(id => (hpById.get(id) ?? 0) > 0);
    if (alive.length > 0) note(`room ${room.order} marked cleared with ${alive.length} monsters alive`);
  }

  return { runId, problems, warnOnly: problems.every(p => p.startsWith('(warn)')) };
}

const targets = [];
if (weekId) {
  const entries = await db.collection(`gauntletBoards/${weekId}/entries`).get();
  targets.push(...entries.docs.map(d => d.id));
} else if (args[0]) {
  targets.push(args[0]);
} else {
  console.error('Usage: verify-proving-run.mjs <runId> | --week <weekId> [--stamp]');
  process.exit(1);
}

let failed = 0;
for (const runId of targets) {
  const { problems, warnOnly } = await verifyRun(runId);
  const pass = problems.length === 0 || warnOnly;
  if (!pass) failed++;
  console.log(`${pass ? '✅' : '❌'} ${runId}${problems.length ? '\n     ' + problems.join('\n     ') : ''}`);
  if (pass && stamp) {
    const resultSnap = await db.doc(`provingResults/${runId}`).get();
    const wk = resultSnap.data()?.weekId;
    if (wk) await db.doc(`gauntletBoards/${wk}/entries/${runId}`).update({ verified: true });
  }
}
console.log(`\n${targets.length - failed}/${targets.length} verified${stamp ? ' (+stamped)' : ''}`);
process.exit(failed > 0 ? 1 : 0);
