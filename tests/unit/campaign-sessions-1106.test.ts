/**
 * 0.8.353 (F-SCHED2, plan decision 9): the session scheduler's per-time vote reset, past sessions locked, the old
 * `campaign.nextSession` field kept as the mirror of the confirmed session, times stored as instants with an offset
 * and shown with the zone's name, and the Cloud Function's notices naming times in the recipient's zone.
 * The security rules are checked on the emulator by scripts/check-session-rules.mjs; the trigger by
 * scripts/check-session-functions.mjs.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  planSessionSave, currentVotes, voteResetInfo, voteWasReset, tally, votesOnTime, pickCounts, votesCountFrom,
  sessionLockMs, isPastSession, planNextSessionMirror, nextSessionMirrorValue, legacySession, withLegacySession,
  votesWithLegacy, hasZone, isoWithOffset, localInputToIso, formatSessionTime, SESSION_GRACE_MS,
  LEGACY_SESSION_ID, LEGACY_OPTION_ID,
  type CampaignSession, type SessionVote,
} from '../../packages/client/src/utils/sessionSchedule.js';
// @ts-ignore — plain JS module without types (functions/ has no build step)
import { planSessionNotice, formatSessionNotice, sessionNoticeTimes, formatInstant } from '../../functions/sessionsCore.js';

const H = 60 * 60 * 1000;
const NOW = Date.parse('2026-11-06T18:00:00.000Z');
const at = (hoursFromNow: number) => new Date(NOW + hoursFromNow * H).toISOString();
const v = (uid: string, picks: SessionVote['picks'], optionsVersion = 1): SessionVote => ({ uid, picks, optionsVersion });

/** A session as 0.8.353 writes it: every time with `since`. */
function sess(id: string, options: Record<string, [number, number]>, over: Partial<CampaignSession> = {}): CampaignSession {
  return {
    id, title: id, optionsVersion: 1, chosenOptionId: null, keepVotesFrom: 1, rev: 1,
    options: Object.fromEntries(Object.entries(options).map(([k, [h, since]]) => [k, { at: at(h), since }])),
    ...over,
  };
}
let n = 0;
const ids = () => `n${++n}`;

/** Apply a plan to a session the way saveSession stores it. */
function applied(s: CampaignSession, p: ReturnType<typeof planSessionSave>): CampaignSession {
  return { ...s, options: p.options, optionsVersion: p.optionsVersion, chosenOptionId: p.chosenOptionId, keepVotesFrom: p.keepVotesFrom, rev: p.rev };
}

// ── item 1: per-time reset ────────────────────────────────────────────────────────────

test('changing ONE time resets the votes on that time only', () => {
  const s = sess('s', { a: [24, 1], b: [48, 1], c: [72, 1] });
  const votes = [v('p1', { a: 'yes', b: 'yes', c: 'no' }), v('p2', { b: 'maybe' }), v('p3', { a: 'no' })];
  const p = planSessionSave(s, { title: 's', note: '', options: { a: s.options.a, b: { at: at(50) }, c: s.options.c } }, ids);
  assert.equal(p.timesChanged, true);
  assert.equal(p.resetsVotes, true);
  assert.equal(p.optionsVersion, 2);
  assert.equal(p.changed.length, 1);
  assert.equal(p.changed[0].fromId, 'b');
  assert.notEqual(p.changed[0].id, 'b', 'the edited time is stored under a new id');
  assert.equal(p.options[p.changed[0].id].since, 2);
  assert.deepEqual(p.options.a, s.options.a, 'an untouched time is stored exactly as it was');
  const after = applied(s, p);
  const t = tally(after, votes);
  assert.deepEqual(t.a, { yes: ['p1'], maybe: [], no: ['p3'] }, 'votes on a are kept');
  assert.deepEqual(t.c, { yes: [], maybe: [], no: ['p1'] }, 'votes on c are kept');
  assert.deepEqual(t[p.changed[0].id], { yes: [], maybe: [], no: [] }, 'the changed time starts empty');
  assert.equal(votesOnTime(s, votes, 'b'), 2, 'what the DM is warned about: two votes on b');
});

test('adding a time starts it with no votes and resets nothing', () => {
  const s = sess('s', { a: [24, 1] }, { chosenOptionId: 'a' });
  const votes = [v('p1', { a: 'yes' })];
  const p = planSessionSave(s, { title: 's', note: '', options: { a: s.options.a, x: { at: at(30) } } }, ids);
  assert.equal(p.resetsVotes, false);
  assert.deepEqual(p.added.map((x) => x.id), ['x']);
  assert.equal(p.chosenOptionId, 'a', 'the confirmation stays');
  const after = applied(s, p);
  assert.deepEqual(tally(after, votes).a.yes, ['p1']);
  assert.deepEqual(tally(after, votes).x.yes, []);
  assert.equal(voteWasReset(after, votes[0]), false, 'nobody is told to vote again for an added time');
});

test('removing a time drops its votes only', () => {
  const s = sess('s', { a: [24, 1], b: [48, 1] });
  const votes = [v('p1', { a: 'yes', b: 'no' })];
  const p = planSessionSave(s, { title: 's', note: '', options: { a: s.options.a } }, ids);
  assert.equal(p.resetsVotes, true);
  assert.deepEqual(p.removed.map((x) => x.id), ['b']);
  const after = applied(s, p);
  assert.deepEqual(currentVotes(after, votes)[0].picks, { a: 'yes' });
  const info = voteResetInfo(after, votes[0]);
  assert.deepEqual(info, { lost: 1, newTimes: [] }, 'p1 lost one pick; there is no new time to name');
});

test('a title/note edit keeps everything (version, rev+1 only, options untouched, confirmation)', () => {
  const s = sess('s', { a: [24, 1], b: [48, 1] }, { optionsVersion: 4, chosenOptionId: 'b', rev: 7, keepVotesFrom: 2 });
  const p = planSessionSave(s, { title: 'Renamed', note: 'n', options: { a: s.options.a, b: s.options.b } }, ids);
  assert.equal(p.timesChanged, false);
  assert.equal(p.optionsVersion, 4);
  assert.equal(p.chosenOptionId, 'b');
  assert.equal(p.rev, 8);
  assert.equal(p.keepVotesFrom, 2);
  assert.deepEqual(p.options, s.options);
});

test('editing the confirmed time clears the confirmation; editing another keeps it', () => {
  const s = sess('s', { a: [24, 1], b: [48, 1] }, { chosenOptionId: 'a' });
  assert.equal(planSessionSave(s, { title: 's', note: '', options: { a: { at: at(25) }, b: s.options.b } }, ids).chosenOptionId, null);
  assert.equal(planSessionSave(s, { title: 's', note: '', options: { a: s.options.a, b: { at: at(49) } } }, ids).chosenOptionId, 'a');
});

test('"vote again" names the times that are new since my vote; voting again clears it', () => {
  const s = sess('s', { a: [24, 1], b: [48, 1] });
  const mine = v('p1', { a: 'yes', b: 'yes' });
  const p = planSessionSave(s, { title: 's', note: '', options: { a: s.options.a, b: { at: at(50) }, c: { at: at(60) } } }, ids);
  const after = applied(s, p);
  const info = voteResetInfo(after, mine);
  assert.equal(info?.lost, 1);
  assert.deepEqual(info?.newTimes.map((x) => x.at), [at(50), at(60)], 'the changed time and the added one');
  // The card re-saves the picks that still count plus the new one, stamped with the new version.
  const again = v('p1', { ...currentVotes(after, [mine])[0].picks, [p.changed[0].id]: 'maybe' }, after.optionsVersion);
  assert.equal(voteResetInfo(after, again), null);
  assert.deepEqual(currentVotes(after, [again])[0].picks, { a: 'yes', [p.changed[0].id]: 'maybe' });
});

test('a player who never voted is not told to vote again', () => {
  const s = sess('s', { a: [24, 1] }, { optionsVersion: 3 });
  assert.equal(voteResetInfo(s, undefined), null);
});

test('0.8.351 sessions (no since, no keepVotesFrom): votes from an older version stay reset; the first 0.8.353 save pins that', () => {
  // A 0.8.351 session whose times were changed once (version 2): its version-1 votes were reset then.
  const old: CampaignSession = { id: 'o', title: 'o', optionsVersion: 2, chosenOptionId: null, options: { a: { at: at(24) }, b: { at: at(48) } } };
  const votes = [v('p1', { a: 'yes' }, 1), v('p2', { b: 'yes' }, 2)];
  assert.equal(votesCountFrom(old), 2);
  assert.deepEqual(currentVotes(old, votes).map((x) => x.uid), ['p2'], 'as in 0.8.351');
  // The first 0.8.353 save adds a time: keepVotesFrom is pinned at 2, so p1 stays reset and p2 keeps counting.
  const p = planSessionSave(old, { title: 'o', note: '', options: { ...old.options, c: { at: at(72) } } }, ids);
  assert.equal(p.keepVotesFrom, 2);
  assert.equal(p.rev, 1);
  const after = applied(old, p);
  assert.deepEqual(currentVotes(after, votes).map((x) => x.uid), ['p2']);
  assert.equal(pickCounts(after, v('p3', {}, 2), 'a'), true);
  assert.equal(pickCounts(after, v('p3', {}, 2), 'c'), false, 'the new time counts only from version 3');
});

test('the legacy session: its RSVPs keep counting until its one time is changed', () => {
  const legacy = legacySession({ date: '2026-11-08T19:00', note: 'crypt' })!;
  const votes = votesWithLegacy(legacy, [], { p1: 'yes' });
  // a title edit (written forward as sessions/legacy)
  const p1 = planSessionSave(legacy, { title: 'Crypt', note: '', options: legacy.options }, ids);
  assert.equal(p1.optionsVersion, 1);
  assert.deepEqual(tally(applied(legacy, p1), votes)[LEGACY_OPTION_ID].yes, ['p1']);
  // adding a second time keeps the RSVP on the first
  const p2 = planSessionSave(legacy, { title: 'Crypt', note: '', options: { ...legacy.options, x: { at: at(30) } } }, ids);
  assert.deepEqual(tally(applied(legacy, p2), votes)[LEGACY_OPTION_ID].yes, ['p1']);
  // changing the one time resets it
  const p3 = planSessionSave(legacy, { title: 'Crypt', note: '', options: { [LEGACY_OPTION_ID]: { at: at(30) } } }, ids);
  assert.equal(currentVotes(applied(legacy, p3), votes).length, 0);
});

// ── item 2: past sessions locked ───────────────────────────────────────────────────────

test('the lock: the confirmed time (else the latest time) plus the grace; none without times', () => {
  const s = sess('s', { a: [24, 1], b: [48, 1] });
  assert.equal(sessionLockMs(s), Date.parse(at(48)) + SESSION_GRACE_MS);
  assert.equal(sessionLockMs({ ...s, chosenOptionId: 'a' }), Date.parse(at(24)) + SESSION_GRACE_MS);
  assert.equal(sessionLockMs(sess('e', {})), null);
  assert.equal(planSessionSave(null, { title: 'n', note: '', options: { a: { at: at(10) } } }).lockAtMs, Date.parse(at(10)) + SESSION_GRACE_MS);
  const p = planSessionSave({ ...s, chosenOptionId: 'a' }, { title: 's', note: '', options: { a: s.options.a, b: s.options.b } }, ids);
  assert.equal(p.lockAtMs, Date.parse(at(24)) + SESSION_GRACE_MS, 'a save re-states the lock');
  assert.equal(isPastSession(s, Date.parse(at(48)) + SESSION_GRACE_MS + 1), true);
  assert.equal(isPastSession(s, Date.parse(at(48)) + SESSION_GRACE_MS - 1), false);
});

// ── item 3: the old field follows the confirmed session ─────────────────────────────────

test('mirror: the nearest confirmed session document, with its title and note and its id', () => {
  const far = sess('far', { a: [200, 1] }, { chosenOptionId: 'a', title: 'Far' });
  const near = sess('near', { a: [50, 1] }, { chosenOptionId: 'a', title: 'Near', note: 'bring dice' });
  const open = sess('open', { a: [10, 1] });
  assert.deepEqual(nextSessionMirrorValue([far, near, open], NOW), { date: at(50), note: 'Near — bring dice', sessionId: 'near' });
  assert.deepEqual(planNextSessionMirror([far, near, open], null, NOW), { write: true, value: { date: at(50), note: 'Near — bring dice', sessionId: 'near' } });
  assert.deepEqual(planNextSessionMirror([far, near], { date: at(50), note: 'Near — bring dice', sessionId: 'near' }, NOW), { write: false }, 'already right');
  assert.deepEqual(planNextSessionMirror([open], { date: at(50), sessionId: 'near' }, NOW), { write: true, value: null }, 'nothing confirmed any more: cleared');
  assert.deepEqual(planNextSessionMirror([open], null, NOW), { write: false }, 'nothing to write');
  const past = sess('past', { a: [-48, 1] }, { chosenOptionId: 'a' });
  assert.deepEqual(planNextSessionMirror([past], { date: at(-48), sessionId: 'past' }, NOW), { write: true, value: null }, 'a session that went by is not next');
});

test('mirror: never written over an old session that was not written forward; the reader ignores a mirror', () => {
  const doc = sess('s1', { a: [50, 1] }, { chosenOptionId: 'a' });
  const oldField = { date: '2026-11-08T19:00', note: 'old' };
  assert.deepEqual(planNextSessionMirror([doc], oldField, NOW), { write: false }, 'the field IS a session here');
  const forward = sess(LEGACY_SESSION_ID, { [LEGACY_OPTION_ID]: [-100, 1] }, { chosenOptionId: LEGACY_OPTION_ID });
  assert.equal(planNextSessionMirror([doc, forward], oldField, NOW).write, true, 'once sessions/legacy exists the old field is stale');
  const mirror = { date: at(50), sessionId: 's1' };
  assert.equal(legacySession(mirror), null);
  assert.equal(withLegacySession([doc], mirror).length, 1, 'no phantom "Next session" from the mirror');
});

// ── item 4: time zones ─────────────────────────────────────────────────────────────────

test('times are stored with an offset and shown with the zone name; old wall-clock values say so', () => {
  assert.equal(isoWithOffset(Date.parse('2026-11-09T00:00:00Z'), -300), '2026-11-08T19:00:00-05:00');
  assert.equal(isoWithOffset(Date.parse('2026-11-09T00:00:00Z'), 330), '2026-11-09T05:30:00+05:30');
  assert.equal(Date.parse(isoWithOffset(1_800_000_000_000, -300)), 1_800_000_000_000, 'the same instant');
  const local = localInputToIso('2026-11-08T19:00');
  assert.ok(hasZone(local));
  assert.equal(Date.parse(local), Date.parse('2026-11-08T19:00'), 'the DM\'s wall clock, as an instant');
  assert.equal(hasZone('2026-11-08T19:00'), false);
  assert.equal(hasZone('2026-11-09T00:00:00.000Z'), true);
  const ny = formatSessionTime('2026-11-08T19:00:00-05:00', { timeZone: 'America/New_York' });
  assert.equal(ny.zoneKnown, true);
  assert.match(ny.text, /Sun, Nov 8, 7:00\s?PM EST/);
  const la = formatSessionTime('2026-11-08T19:00:00-05:00', { timeZone: 'America/Los_Angeles' });
  assert.match(la.text, /4:00\s?PM PST/, 'the same instant in another viewer\'s zone');
  const old = formatSessionTime('2026-11-08T19:00', { timeZone: 'America/Los_Angeles' });
  assert.equal(old.zoneKnown, false);
  assert.match(old.text, /7:00\s?PM$/, 'a wall-clock value stays as written (viewer-local), no zone name');
});

// ── item 6: the Cloud Function's notices ──────────────────────────────────────────────────

test('notice times: vote = every time; confirmed = the confirmed one; times-changed = the new ones + removed count', () => {
  const before = { options: { a: { at: '2026-11-08T19:00:00-05:00' }, b: { at: '2026-11-09T19:00:00-05:00' } }, optionsVersion: 1 };
  const after = { options: { a: before.options.a, n1: { at: '2026-11-10T19:00:00-05:00', since: 2 } }, optionsVersion: 2, chosenOptionId: null };
  assert.equal(planSessionNotice(before, after), 'times-changed');
  assert.deepEqual(sessionNoticeTimes('times-changed', before, after), { times: ['2026-11-10T19:00:00-05:00'], removed: 1 });
  assert.deepEqual(sessionNoticeTimes('vote', null, before).times, ['2026-11-08T19:00:00-05:00', '2026-11-09T19:00:00-05:00']);
  assert.deepEqual(sessionNoticeTimes('confirmed', after, { ...after, chosenOptionId: 'a' }).times, ['2026-11-08T19:00:00-05:00']);
  // a 0.8.351 client's in-place edit is still named
  const inPlace = { options: { a: { at: '2026-11-08T20:00:00-05:00' }, b: before.options.b }, optionsVersion: 2 };
  assert.deepEqual(sessionNoticeTimes('times-changed', before, inPlace), { times: ['2026-11-08T20:00:00-05:00'], removed: 0 });
});

test('notice text: in the recipient\'s zone when known, else the UTC instant; a wall-clock value as written', () => {
  assert.match(formatInstant('2026-11-08T19:00:00-05:00', 'America/Chicago'), /Sun, Nov 8, 6:00\s?PM CST/);
  assert.equal(formatInstant('2026-11-08T19:00:00-05:00'), '2026-11-09 00:00 UTC');
  assert.equal(formatInstant('2026-11-08T19:00:00-05:00', 'Not/AZone'), '2026-11-09 00:00 UTC');
  assert.equal(formatInstant('2026-11-08T19:00', 'America/Chicago'), '2026-11-08 19:00 (time zone not recorded)');
  const changed = formatSessionNotice('times-changed', 'Crypt Crawl', { title: 'Finale' }, { times: ['2026-11-10T19:00:00-05:00'], removed: 1, timeZone: 'America/New_York' });
  assert.match(changed.title, /times changed for Finale/);
  assert.match(changed.body, /New time: Tue, Nov 10, 7:00\s?PM EST\./);
  assert.match(changed.body, /1 time was removed/);
  assert.match(changed.body, /still count/);
  const confirmed = formatSessionNotice('confirmed', 'Crypt Crawl', { title: 'Finale' }, { times: ['2026-11-10T19:00:00-05:00'] });
  assert.match(confirmed.body, /^2026-11-11 00:00 UTC — see it/);
  const vote = formatSessionNotice('vote', 'C', { title: 'F' }, { times: ['2026-11-10T19:00:00-05:00', '2026-11-11T19:00:00-05:00', '2026-11-12T19:00:00-05:00', '2026-11-13T19:00:00-05:00'], timeZone: 'Europe/London' });
  assert.match(vote.body, /and 1 more/);
  assert.match(vote.body, /GMT/);
});
