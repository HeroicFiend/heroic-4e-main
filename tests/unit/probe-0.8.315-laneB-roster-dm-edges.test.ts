/**
 * Lane B (0.8.315) adversarial probe for campaignRoster.ts, filling in the
 * exact matrix the assignment asked for that the lane's own
 * campaign-roster-hidden.test.ts doesn't spell out verbatim (it covers the
 * same ground through named scenarios; this pins the literal cells).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isRosterDm, omitHiddenCombatants } from '../../packages/client/src/utils/campaignRoster.ts';

const MEMBERS = [
  { uid: 'dm', role: 'dm', characterIds: [] },
  { uid: 'co', role: 'co-dm', characterIds: [] },
  { uid: 'p1', role: 'player', characterIds: [] },
];
const OWNED = { dmUid: 'dm' };

test('isRosterDm — owner uid matches campaign.dmUid', () => {
  assert.equal(isRosterDm(OWNED, 'dm', MEMBERS), true);
});

test('isRosterDm — member role "dm"', () => {
  // A campaign whose dmUid is someone else, but this uid's member row says 'dm'
  // (e.g. ownership transferred without the member doc catching up).
  assert.equal(isRosterDm({ dmUid: 'someone-else' }, 'dm', MEMBERS), true);
});

test('isRosterDm — member role "co-dm"', () => {
  assert.equal(isRosterDm(OWNED, 'co', MEMBERS), true);
});

test('isRosterDm — member role "player"', () => {
  assert.equal(isRosterDm(OWNED, 'p1', MEMBERS), false);
});

test('isRosterDm — uid not present in members at all', () => {
  assert.equal(isRosterDm(OWNED, 'stranger', MEMBERS), false);
});

test('isRosterDm — members undefined: owner still true, non-owner false', () => {
  assert.equal(isRosterDm(OWNED, 'dm', undefined), true);
  assert.equal(isRosterDm(OWNED, 'p1', undefined), false);
});

test('isRosterDm — members null: owner still true, non-owner false', () => {
  assert.equal(isRosterDm(OWNED, 'dm', null), true);
  assert.equal(isRosterDm(OWNED, 'co', null), false);
});

test('isRosterDm — campaign undefined: false for a plain player, no throw', () => {
  assert.doesNotThrow(() => isRosterDm(undefined, 'p1', MEMBERS));
  assert.equal(isRosterDm(undefined, 'p1', MEMBERS), false);
});

test('isRosterDm — campaign undefined does NOT blank out a dm/co-dm member role', () => {
  // dmUid can't match (there's no campaign to hold it), but the member row's
  // OWN role is still enough — same rule the rules-file's isDMorCoDM() uses,
  // and the same thing campaign-roster-hidden.test.ts pins as
  // "the member row alone is enough — the role is what the rules test too".
  // This is intentional, not a bug: worth stating explicitly since it is
  // easy to misread "campaign undefined -> false" as an unconditional rule.
  assert.equal(isRosterDm(undefined, 'dm', MEMBERS), true);
  assert.equal(isRosterDm(undefined, 'co', MEMBERS), true);
});

test('isRosterDm — campaign null: false, no throw', () => {
  assert.doesNotThrow(() => isRosterDm(null, 'dm', MEMBERS));
});

test('isRosterDm — uid null/undefined is never the DM even against a matching dmUid-less campaign', () => {
  assert.equal(isRosterDm(OWNED, null, MEMBERS), false);
  assert.equal(isRosterDm(OWNED, undefined, MEMBERS), false);
});

// ── omitHiddenCombatants: hidden set empty/undefined must be identity ──────

const ROWS = [
  { charId: 'a' },
  { charId: 'b' },
  { charId: null },
  {},
];

test('omitHiddenCombatants — empty hidden set is the identity, for players and DM alike', () => {
  assert.deepEqual(omitHiddenCombatants(ROWS, new Set(), false), ROWS);
  assert.deepEqual(omitHiddenCombatants(ROWS, new Set(), true), ROWS);
});

test('omitHiddenCombatants — hidden set genuinely undefined at runtime (a caller that skips hiddenCharacterSet())', () => {
  // The TS signature says a set, but nothing at runtime stops a caller
  // passing undefined (a ref that has not hydrated yet). As first written
  // the player path read `hidden.size` unguarded and threw a TypeError,
  // which in a live initiative panel is a blank list. It now passes the
  // rows through: nothing is known to be hidden, so nothing is dropped.
  assert.doesNotThrow(() => omitHiddenCombatants(ROWS, undefined as unknown as ReadonlySet<string>, true),
    'isDm=true short-circuits before the set is read at all');
  assert.doesNotThrow(() => omitHiddenCombatants(ROWS, undefined as unknown as ReadonlySet<string>, false),
    'a player with no hidden set gets the list, not a TypeError');
  assert.deepEqual(omitHiddenCombatants(ROWS, undefined as unknown as ReadonlySet<string>, false), ROWS);
  assert.deepEqual(omitHiddenCombatants(ROWS, null as unknown as ReadonlySet<string>, false), ROWS);
});

test('omitHiddenCombatants — a combatant with no charId field is never touched, hidden or not', () => {
  const hidden = new Set(['a', 'b']);
  const out = omitHiddenCombatants(ROWS, hidden, false);
  assert.deepEqual(out, [{ charId: null }, {}], 'both charId-less rows survive the filter untouched');
});
