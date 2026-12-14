/**
 * O-OPS (Nov 2026): partial clears (the maintainer's decision, Nov 3, on a user's 71huIGQTTPdPRCtnWkIi) and run
 * provenance on the server (Session H).
 *
 * - A Gauntlet run that clears the FINALE with a main room untouched is a victory; the board scores the rooms
 *   actually cleared ("2/3"), rank order stays rooms → rounds → surges, so a full clear always outranks a partial.
 * - The server verifier (routes/proving.ts via shared/proving/runTypes.ts) accepts a partial clear instead of
 *   refusing it, and still refuses a result that over-reports its rooms (the engine said 3, the record 2).
 * - The board entry records the seed, generator version, engine schema and app version of the record.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  isPartialClear, provenanceLine, rankScoreOf, replayTupleProblems, roomsLabel, runProvenanceOf, setupMetaProblems,
  stampTupleProblems, type DerivedRunTuple,
} from '../../packages/shared/src/proving/runTypes.js';
import { roundsFromRooms } from '../../packages/server/src/routes/proving.js';
import type { EncounterState } from '../../packages/shared/src/combat/types.js';

const derived = (over: Partial<DerivedRunTuple> = {}): DerivedRunTuple => ({
  roomsCleared: 3, finaleCleared: true, rounds: 14, surgesSpent: 5, knockouts: 1, outcome: 'victory', ...over,
});
const sub = (over: Partial<{ roomsCleared: number; rounds: number; surgesSpent: number; knockouts: number }> = {}) => ({
  roomsCleared: 3, rounds: 14, surgesSpent: 5, knockouts: 1, ...over,
});

test('a full clear verifies', () => {
  assert.deepEqual(replayTupleProblems('complete', sub(), derived()), []);
});

test('a partial clear — the finale and one other room — verifies with its honest count', () => {
  const d = derived({ roomsCleared: 2, rounds: 9 });
  assert.deepEqual(replayTupleProblems('complete', sub({ roomsCleared: 2, rounds: 9 }), d), []);
});

test('71huIGQT: a result that says 3 rooms when the record cleared 2 is refused', () => {
  const problems = replayTupleProblems('complete', sub({ roomsCleared: 3, rounds: 9 }), derived({ roomsCleared: 2, rounds: 9 }));
  assert.equal(problems.length, 1);
  assert.match(problems[0], /rooms cleared \(3\) do not match the engine record \(2\)/);
});

test('a complete run whose record never cleared the finale, or did not end in a victory, is refused', () => {
  assert.match(replayTupleProblems('complete', sub({ roomsCleared: 2 }), derived({ roomsCleared: 2, finaleCleared: false }))[0], /does not clear the finale/);
  assert.match(replayTupleProblems('complete', sub(), derived({ outcome: 'retreat' }))[0], /does not end in a victory/);
});

test('rounds, surges and knockouts still have to be the record\'s', () => {
  const p = replayTupleProblems('complete', sub({ rounds: 13, surgesSpent: 4, knockouts: 0 }), derived());
  assert.equal(p.length, 3);
  assert.match(p.join(' | '), /rounds \(13\).*surges spent \(4\).*knockouts \(0\)/);
});

test('a loss: not a victory in the record, the rooms are the record\'s, recorded rounds not below it', () => {
  const d = derived({ roomsCleared: 1, finaleCleared: false, outcome: 'wipe', rounds: 6 });
  assert.deepEqual(replayTupleProblems('wiped', sub({ roomsCleared: 1, rounds: 7 }), d), []);
  assert.match(replayTupleProblems('wiped', sub({ roomsCleared: 1, rounds: 7 }), { ...d, outcome: 'victory' })[0], /recorded as a loss/);
  assert.match(replayTupleProblems('wiped', sub({ roomsCleared: 1, rounds: 5 }), d)[0], /fall below/);
  assert.match(replayTupleProblems('wiped', sub({ roomsCleared: 2, rounds: 7 }), d)[0], /rooms cleared \(2\)/);
});

test('the record cross-check (no replay) takes a partial clear from the per-room stamps', () => {
  const rooms = [{ order: 1, rounds: 4 }, { order: 2 }, { order: 3, rounds: 5 }];
  assert.deepEqual(stampTupleProblems('complete', { roomsCleared: 2, rounds: 9 }, rooms), []);
  assert.match(stampTupleProblems('complete', { roomsCleared: 3, rounds: 9 }, rooms)[0], /per-room stamps/, 'over-reported rooms');
  assert.match(stampTupleProblems('complete', { roomsCleared: 2, rounds: 8 }, [{ order: 1, rounds: 4 }, { order: 2, rounds: 4 }, { order: 3 }]).join(' '), /must clear the finale/);
  assert.deepEqual(stampTupleProblems('complete', { roomsCleared: 3, rounds: 12 }, [{ order: 1, rounds: 4 }, { order: 2, rounds: 4 }, { order: 3, rounds: 4 }]), []);
  assert.deepEqual(stampTupleProblems('wiped', { roomsCleared: 1, rounds: 6 }, [{ order: 1, rounds: 4 }]), []);
  assert.match(stampTupleProblems('wiped', { roomsCleared: 1, rounds: 3 }, [{ order: 1, rounds: 4 }])[0], /fall below/);
});

test('rank order stays rooms → rounds → surges: any full clear outranks any partial clear', () => {
  const slowFull = rankScoreOf(3, 120, 40);
  const fastPartial = rankScoreOf(2, 5, 0);
  assert.ok(slowFull > fastPartial);
  assert.ok(rankScoreOf(2, 9, 3) > rankScoreOf(2, 10, 0), 'fewer rounds first');
  assert.ok(rankScoreOf(2, 9, 3) > rankScoreOf(2, 9, 4), 'then fewer surges');
});

test('the card and board say "2/3"; a partial clear is a complete run short of 3', () => {
  assert.equal(roomsLabel(2), '2/3');
  assert.equal(roomsLabel(3), '3/3');
  assert.equal(isPartialClear('complete', 2), true);
  assert.equal(isPartialClear('complete', 3), false);
  assert.equal(isPartialClear('wiped', 2), false);
});

test('roundsFromRooms says whether the finale (last engine room) fell, and sums only the cleared rooms', () => {
  const state = {
    history: { thisEncounter: { roomsCleared: ['room-4', 'room-side', 'room-9'] } },
    battlefield: { rooms: [
      { id: 'room-4', alertedRound: 1, clearedRound: 4 },
      { id: 'room-6', alertedRound: null, clearedRound: null },
      { id: 'room-9', alertedRound: 8, clearedRound: 12 },
      { id: 'room-side', alertedRound: 5, clearedRound: 6 },
    ] },
  } as unknown as EncounterState;
  const r = roundsFromRooms(state, ['room-4', 'room-6', 'room-9']);
  assert.deepEqual(r.cleared, ['room-4', 'room-9']);
  assert.equal(r.rounds, 4 + 5);
  assert.equal(r.finaleCleared, true);
  assert.equal(roundsFromRooms(state, ['room-4', 'room-9', 'room-6']).finaleCleared, false);
  assert.equal(roundsFromRooms(state, []).finaleCleared, false);
});

test('provenance: seed and generator from the run, engine schema and app version from the setup meta', () => {
  const pb = { seed: 123456, delveGenVersion: 11, partySize: 4 };
  assert.deepEqual(runProvenanceOf(pb, { engineSchema: 97, appVersion: '0.8.349' }, 97),
    { seed: 123456, delveGenVersion: 11, engineSchema: 97, appVersion: '0.8.349' });
  // older records: no appVersion in the meta; the state's schema stands in for a missing meta schema
  assert.deepEqual(runProvenanceOf(pb, {}, 96), { seed: 123456, delveGenVersion: 11, engineSchema: 96, appVersion: null });
  // no record read at all (pre-engine / unavailable)
  assert.deepEqual(runProvenanceOf(pb), { seed: 123456, delveGenVersion: 11, engineSchema: null, appVersion: null });
  // host-written meta: junk is dropped, never stored
  assert.equal(runProvenanceOf(pb, { appVersion: '<script>alert(1)</script>', engineSchema: '97' }).appVersion, null);
  assert.equal(runProvenanceOf(pb, { appVersion: 'dev' }).appVersion, null);
  assert.equal(runProvenanceOf(pb, { engineSchema: 97.5 }).engineSchema, null);
  assert.equal(provenanceLine(runProvenanceOf(pb, { engineSchema: 97, appVersion: '0.8.349' })), 'seed 123456 · generator v11 · engine 97 · app 0.8.349');
  assert.equal(provenanceLine({ delveGenVersion: 10 }), 'generator v10');
  assert.equal(provenanceLine(null), '');
});

test('the verifier refuses a setup whose meta names another seed, generator or party size', () => {
  const pb = { seed: 1, delveGenVersion: 11, partySize: 4 };
  assert.deepEqual(setupMetaProblems(pb, { seed: 1, delveGenVersion: 11, partySize: 4, appVersion: '0.8.349' }), []);
  assert.deepEqual(setupMetaProblems(pb, null), []);
  assert.deepEqual(setupMetaProblems(pb, {}), [], 'older metas without the fields are not refused');
  const p = setupMetaProblems(pb, { seed: 2, delveGenVersion: 10, partySize: 3 });
  assert.equal(p.length, 3);
  assert.match(p[1], /generator v10, the run by v11/);
});

test('wiring: submit verifies with the shared tuple checks and stores victory + provenance; the host counts honestly', () => {
  const route = readFileSync(new URL('../../packages/server/src/routes/proving.ts', import.meta.url), 'utf8');
  assert.match(route, /problems\.push\(\.\.\.replayTupleProblems\(pb\.state, r, verdict\.derived\)\);/);
  assert.match(route, /problems\.push\(\.\.\.stampTupleProblems\(pb\.state, r, pb\.rooms \?\? \[\]\)\);/);
  assert.match(route, /problems\.push\(\.\.\.setupMetaProblems\(pb, meta\)\);/);
  assert.doesNotMatch(route, /d\.roomsCleared !== pb\.engineRooms\.length/, 'a complete run no longer has to clear every room');
  assert.match(route, /victory: pb\.state === 'complete',\s*provenance,/, 'on the board entry');
  assert.match(route, /seed: pb\.seed, delveGenVersion: pb\.delveGenVersion,\s*provenance,/, 'and on provingResults');
  const run = readFileSync(new URL('../../packages/client/src/composables/useDelveRun.ts', import.meta.url), 'utf8');
  const compute = run.slice(run.indexOf('function computeResult('), run.indexOf('async function finish('));
  assert.doesNotMatch(compute, /complete \? \(pol\?\.rooms\.length/, 'a victory no longer reports every room');
  assert.match(compute, /const roomsClearedN = clearedIds\.length;/);
  // 0.8.353 (O-GEN2; WHPqRE6JY5tX1MzHbTER): the finale falling WINS the delve; the host's Finish the delve ends it with the
  // same victory (the party may look round first).
  assert.match(run, /if \(!s0 \|\| !pol \|\| !delveWon\(s0, pol\)\)[\s\S]{0,900}?outcome: 'victory' \}\);/, 'Finish the delve ends a won delve in victory');
  assert.match(run, /appVersion: APP_VERSION \}\);/, 'the setup meta carries the app version');
});
