/**
 * 0.8.351 (F-SCHED, Discord Nov 5): the session scheduler's pure rules — the vote reset (planSessionSave +
 * currentVotes), the "next session" pick, upcoming/past, the old single-session shape read as one session, and the
 * notice the Cloud Function sends. The security rules are checked on the emulator by scripts/check-session-rules.mjs.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  planSessionSave, currentVotes, voteWasReset, tally, bestOption, pickNextSession, splitSessions, isPastSession,
  legacySession, withLegacySession, votesWithLegacy, sameOptions, localInputToIso, isoToLocalInput,
  LEGACY_SESSION_ID, LEGACY_OPTION_ID, SESSION_GRACE_MS,
  type CampaignSession, type SessionVote,
} from '../../packages/client/src/utils/sessionSchedule.js';
// @ts-ignore — plain JS module without types (functions/ has no build step)
import { planSessionNotice, formatSessionNotice } from '../../functions/sessionsCore.js';

const H = 60 * 60 * 1000;
const NOW = Date.parse('2026-11-05T18:00:00.000Z');
const at = (hoursFromNow: number) => new Date(NOW + hoursFromNow * H).toISOString();

function sess(id: string, options: Record<string, number>, over: Partial<CampaignSession> = {}): CampaignSession {
  return {
    id, title: id, optionsVersion: 1, chosenOptionId: null,
    options: Object.fromEntries(Object.entries(options).map(([k, h]) => [k, { at: at(h) }])),
    ...over,
  };
}
const v = (uid: string, picks: SessionVote['picks'], optionsVersion = 1): SessionVote => ({ uid, picks, optionsVersion });

// ── the vote reset ──────────────────────────────────────────────────────────────────────

test('a new session starts at version 1, nothing confirmed, no reset', () => {
  const p = planSessionSave(null, { title: 'x', note: '', options: { a: { at: at(24) } } });
  assert.equal(p.timesChanged, false);
  assert.equal(p.resetsVotes, false);
  assert.equal(p.optionsVersion, 1);
  assert.equal(p.chosenOptionId, null);
  assert.deepEqual(p.options, { a: { at: at(24), since: 1 } }, '0.8.353: every time stamped since 1');
});

test('editing only the title or note keeps the version, the votes and the confirmation', () => {
  const s = sess('s', { a: 24, b: 48 }, { optionsVersion: 3, chosenOptionId: 'b' });
  const p = planSessionSave(s, { title: 'New title', note: 'new note', options: { ...s.options } });
  assert.equal(p.timesChanged, false);
  assert.equal(p.resetsVotes, false);
  assert.equal(p.optionsVersion, 3);
  assert.equal(p.chosenOptionId, 'b');
  const votes = [v('p1', { a: 'yes' }, 3)];
  assert.equal(currentVotes({ ...s, optionsVersion: p.optionsVersion }, votes).length, 1);
});

// 0.8.353 (F-SCHED2, plan decision 9): adding a time resets nothing and keeps the confirmation (was: every vote reset).
test('adding a time bumps the version but resets no vote and keeps the confirmation', () => {
  const s = sess('s', { a: 24 }, { optionsVersion: 1, chosenOptionId: 'a' });
  const p = planSessionSave(s, { title: 's', note: '', options: { ...s.options, b: { at: at(48) } } });
  assert.equal(p.timesChanged, true);
  assert.equal(p.resetsVotes, false);
  assert.equal(p.optionsVersion, 2);
  assert.equal(p.chosenOptionId, 'a');
});

test('removing a time resets the votes', () => {
  const s = sess('s', { a: 24, b: 48 }, { optionsVersion: 2 });
  const p = planSessionSave(s, { title: 's', note: '', options: { a: s.options.a } });
  assert.equal(p.resetsVotes, true);
  assert.equal(p.optionsVersion, 3);
});

test('editing one time (same id, new hour) resets the votes', () => {
  const s = sess('s', { a: 24, b: 48 });
  const p = planSessionSave(s, { title: 's', note: '', options: { a: { at: at(25) }, b: s.options.b } });
  assert.equal(p.resetsVotes, true);
  assert.equal(p.optionsVersion, 2);
});

test('sameOptions compares ids and times, not key order', () => {
  assert.equal(sameOptions({ a: { at: '1' }, b: { at: '2' } }, { b: { at: '2' }, a: { at: '1' } }), true);
  assert.equal(sameOptions({ a: { at: '1' } }, { a: { at: '1' }, b: { at: '2' } }), false);
  assert.equal(sameOptions({ a: { at: '1' } }, { b: { at: '1' } }), false);
});

test('after a time is edited only the votes on that time reset; the other session keeps its votes', () => {
  const one = sess('one', { a: 24, b: 48 });
  const two = sess('two', { a: 72 });
  const votesOne = [v('p1', { a: 'yes', b: 'no' }), v('p2', { b: 'yes' })];
  const votesTwo = [v('p1', { a: 'yes' })];
  // 0.8.353: edit time b (hour 48 -> 30); it is stored under a new id 'c'
  const p = planSessionSave(one, { title: 'one', note: '', options: { a: one.options.a, b: { at: at(30) } } }, () => 'c');
  const oneAfter = { ...one, options: p.options, optionsVersion: p.optionsVersion, keepVotesFrom: p.keepVotesFrom };
  assert.deepEqual(Object.keys(p.options).sort(), ['a', 'c']);
  assert.deepEqual(currentVotes(oneAfter, votesOne).map((x) => [x.uid, x.picks]), [['p1', { a: 'yes' }]], 'only the picks on b reset');
  assert.equal(voteWasReset(oneAfter, votesOne[0]), true, 'p1 is told to vote again');
  assert.equal(currentVotes(two, votesTwo).length, 1, 'the untouched session keeps its votes');
  // p1 votes again on the new times
  const again = [...votesOne.filter((x) => x.uid !== 'p1'), v('p1', { c: 'yes' }, 2)];
  assert.deepEqual(tally(oneAfter, again).c.yes, ['p1']);
  assert.equal(voteWasReset(oneAfter, again.find((x) => x.uid === 'p1')), false);
});

test('picks for times the session no longer has, or unknown picks, do not count', () => {
  const s = sess('s', { a: 24 });
  const out = currentVotes(s, [v('p1', { a: 'yes', gone: 'yes', b: 'definitely' as any })]);
  assert.deepEqual(out[0].picks, { a: 'yes' });
});

// ── best option and the "next session" pick ───────────────────────────────────────────────

test('best option: most yes, then most maybe, then fewest no, then earliest', () => {
  const s = sess('s', { a: 24, b: 48, c: 72 });
  assert.equal(bestOption(s, [])?.id, 'a', 'no votes: the earliest time');
  assert.equal(bestOption(s, [v('p1', { b: 'yes' }), v('p2', { b: 'yes', a: 'yes' })])?.id, 'b');
  assert.equal(bestOption(s, [v('p1', { a: 'yes', c: 'yes' }), v('p2', { c: 'maybe' })])?.id, 'c');
  assert.equal(bestOption(s, [v('p1', { a: 'yes', b: 'yes' }), v('p2', { a: 'no' })])?.id, 'b');
  assert.equal(bestOption(s, [v('p1', { a: 'yes' }, 7)])?.id, 'a', 'stale votes ignored (still the earliest)');
});

test('best option skips times already past when given now', () => {
  const s = sess('s', { a: -24, b: 48 });
  assert.equal(bestOption(s, [v('p1', { a: 'yes' })], NOW)?.id, 'b');
});

test('next session: the nearest confirmed one wins', () => {
  const far = sess('far', { a: 200 }, { chosenOptionId: 'a' });
  const near = sess('near', { a: 50, b: 100 }, { chosenOptionId: 'b' });
  const open = sess('open', { a: 30 });
  const pick = pickNextSession([far, near, open], {}, NOW);
  assert.equal(pick?.session.id, 'near');
  assert.equal(pick?.optionId, 'b');
  assert.equal(pick?.confirmed, true);
});

test('next session: with nothing confirmed, the session whose best-voted time comes first', () => {
  const a = sess('a', { x: 30, y: 100 });
  const b = sess('b', { x: 60 });
  const votes = { a: [v('p1', { y: 'yes' }), v('p2', { y: 'yes' })], b: [v('p1', { x: 'yes' })] };
  const pick = pickNextSession([a, b], votes, NOW);
  assert.equal(pick?.session.id, 'b', "a's best-voted time is hour 100, b's is hour 60");
  assert.equal(pick?.confirmed, false);
  assert.equal(pick?.yes, 1);
});

test('next session: a confirmed session that already happened does not count; none -> null', () => {
  const past = sess('past', { a: -48 }, { chosenOptionId: 'a' });
  assert.equal(pickNextSession([past], {}, NOW), null);
  assert.equal(pickNextSession([sess('empty', {})], {}, NOW), null);
});

test('a session being played (started within the grace) is still upcoming and still next', () => {
  const now = sess('now', { a: -2 }, { chosenOptionId: 'a' });
  assert.equal(isPastSession(now, NOW), false);
  assert.equal(pickNextSession([now], {}, NOW)?.session.id, 'now');
  assert.equal(isPastSession(now, NOW + SESSION_GRACE_MS), true);
});

test('upcoming sorted by date (confirmed time, else earliest live time; no times last); past newest first', () => {
  const list = [
    sess('noTimes', {}),
    sess('later', { a: 100 }),
    sess('confirmedSoon', { a: 300, b: 20 }, { chosenOptionId: 'b' }),
    sess('old', { a: -100 }, { chosenOptionId: 'a' }),
    sess('older', { a: -300 }),
  ];
  const { upcoming, past } = splitSessions(list, NOW);
  assert.deepEqual(upcoming.map((s) => s.id), ['confirmedSoon', 'later', 'noTimes']);
  assert.deepEqual(past.map((s) => s.id), ['old', 'older']);
});

// ── the old single-session shape ──────────────────────────────────────────────────────────

test('the old nextSession field reads as one confirmed session; its RSVPs count as votes', () => {
  const s = legacySession({ date: '2026-11-08T19:00', note: 'crypt' });
  assert.ok(s);
  assert.equal(s!.id, LEGACY_SESSION_ID);
  assert.equal(s!.chosenOptionId, LEGACY_OPTION_ID);
  assert.equal(s!.note, 'crypt');
  assert.equal(s!.legacy, true);
  const votes = votesWithLegacy(s!, [], { p1: 'yes', p2: 'maybe', p3: 'bogus' });
  assert.deepEqual(tally(s!, votes)[LEGACY_OPTION_ID], { yes: ['p1'], maybe: ['p2'], no: [] });
  assert.equal(legacySession(null), null);
  assert.equal(legacySession({ note: 'no date' }), null);
});

test('once written as sessions/legacy, the old field is ignored; old RSVPs count until its times change', () => {
  const doc = sess(LEGACY_SESSION_ID, {}, { options: { [LEGACY_OPTION_ID]: { at: '2026-11-08T19:00' } }, chosenOptionId: LEGACY_OPTION_ID });
  const list = withLegacySession([doc], { date: '2026-11-08T19:00' });
  assert.equal(list.length, 1);
  assert.equal(list[0].legacy, undefined);
  const rsvps = { p1: 'yes' };
  const docVotes = [v('p2', { [LEGACY_OPTION_ID]: 'no' })];
  assert.equal(currentVotes(doc, votesWithLegacy(doc, docVotes, rsvps)).length, 2);
  const changed = { ...doc, optionsVersion: 2 };
  assert.equal(currentVotes(changed, votesWithLegacy(changed, docVotes, rsvps)).length, 0, 'times changed: both reset');
  assert.equal(withLegacySession([], { date: '2026-11-08T19:00' }).length, 1);
  assert.equal(withLegacySession([], null).length, 0);
});

test('datetime-local <-> ISO round trip in the local zone', () => {
  const iso = localInputToIso('2026-11-08T19:30');
  assert.match(iso, /[+-]\d\d:\d\d$/, "0.8.353: an instant with the DM's own offset");
  assert.equal(isoToLocalInput(iso), '2026-11-08T19:30');
  assert.equal(localInputToIso(''), '');
  assert.equal(isoToLocalInput('2026-11-08T19:30'), '2026-11-08T19:30', 'old values read as local time');
});

// ── the Cloud Function's notice ──────────────────────────────────────────────────────────

test('notice: new session with times -> vote; already confirmed -> confirmed; no times -> nothing', () => {
  assert.equal(planSessionNotice(null, { options: { a: {} }, optionsVersion: 1, chosenOptionId: null }), 'vote');
  assert.equal(planSessionNotice(null, { options: { a: {} }, optionsVersion: 1, chosenOptionId: 'a' }), 'confirmed');
  assert.equal(planSessionNotice(null, { options: {}, optionsVersion: 1 }), null);
  assert.equal(planSessionNotice({ options: {} }, null), null, 'delete: nothing');
});

test('notice: times changed -> vote again; title only -> nothing; confirm -> confirmed; un-confirm -> nothing', () => {
  const before = { title: 'x', options: { a: {} }, optionsVersion: 1, chosenOptionId: null };
  assert.equal(planSessionNotice(before, { ...before, options: { a: {}, b: {} }, optionsVersion: 2 }), 'times-changed');
  assert.equal(planSessionNotice(before, { ...before, title: 'y' }), null);
  assert.equal(planSessionNotice(before, { ...before, chosenOptionId: 'a' }), 'confirmed');
  assert.equal(planSessionNotice({ ...before, chosenOptionId: 'a' }, before), null);
  const msg = formatSessionNotice('times-changed', 'Crypt Crawl', { title: 'Finale' });
  assert.match(msg.title, /times changed for Finale/);
  assert.match(msg.body, /vote again/);
});
