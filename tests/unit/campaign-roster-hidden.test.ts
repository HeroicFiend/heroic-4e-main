import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  hiddenCharacterSet, isCharacterHidden, visibleRoster,
  visibleCharacterIds, visibleControlGrants, isRosterDm, omitHiddenCombatants,
} from '../../packages/client/src/utils/campaignRoster.ts';

/**
 * Hidden campaign characters (Discord #site-help: "add a character
 * but have it hidden to the players … a private NPC character").
 *
 * The filter is the whole feature on the client side, so these are the
 * tests that matter: a hidden character must not reach a player's list by
 * any of the four routes the dashboard and the VTT take.
 */

const MEMBERS = [
  { uid: 'dm', username: 'Aldric', role: 'dm', characterIds: ['npc-1', 'dmpc'] },
  { uid: 'p1', username: 'shale', role: 'player', characterIds: ['hero-1'] },
  { uid: 'p2', username: 'Edda', role: 'player', characterIds: ['hero-2'] },
];
const CAMPAIGN = { hiddenCharacterIds: ['npc-1'] };

test('a player never sees the hidden character', () => {
  const rows = visibleRoster(MEMBERS, hiddenCharacterSet(CAMPAIGN), false);
  assert.deepEqual(rows.map(r => r.charId), ['dmpc', 'hero-1', 'hero-2']);
  // Not greyed out, not "1 hidden" — gone. A row saying something is
  // hidden is still information the DM chose not to share.
  assert.ok(rows.every(r => !r.hidden));
});

test('the DM sees it, flagged', () => {
  const rows = visibleRoster(MEMBERS, hiddenCharacterSet(CAMPAIGN), true);
  assert.deepEqual(rows.map(r => r.charId), ['npc-1', 'dmpc', 'hero-1', 'hero-2']);
  assert.deepEqual(rows.filter(r => r.hidden).map(r => r.charId), ['npc-1']);
});

test('roster slots carry the member they belong to', () => {
  const rows = visibleRoster(MEMBERS, new Set(), false);
  const hero = rows.find(r => r.charId === 'hero-1')!;
  assert.equal(hero.uid, 'p1');
  assert.equal(hero.username, 'shale');
});

test('a character linked twice appears once', () => {
  const dup = [
    { uid: 'dm', username: 'A', characterIds: ['x'] },
    { uid: 'p1', username: 'B', characterIds: ['x', 'y'] },
  ];
  assert.deepEqual(visibleRoster(dup, new Set(), true).map(r => r.charId), ['x', 'y']);
});

test('a campaign with no hidden list behaves as before', () => {
  assert.equal(hiddenCharacterSet(null).size, 0);
  assert.equal(hiddenCharacterSet(undefined).size, 0);
  assert.equal(hiddenCharacterSet({}).size, 0);
  assert.equal(hiddenCharacterSet({ hiddenCharacterIds: null }).size, 0);
  assert.deepEqual(
    visibleRoster(MEMBERS, hiddenCharacterSet({}), false).map(r => r.charId),
    ['npc-1', 'dmpc', 'hero-1', 'hero-2'],
  );
});

test('junk in the hidden list does not hide anything', () => {
  const s = hiddenCharacterSet({ hiddenCharacterIds: ['', 'npc-1'] as string[] });
  assert.deepEqual([...s], ['npc-1']);
  assert.equal(isCharacterHidden('npc-1', CAMPAIGN), true);
  assert.equal(isCharacterHidden('hero-1', CAMPAIGN), false);
});

test('a member row shows the hidden character only to the DM', () => {
  const hidden = hiddenCharacterSet(CAMPAIGN);
  assert.deepEqual(visibleCharacterIds(['npc-1', 'dmpc'], hidden, false), ['dmpc']);
  assert.deepEqual(visibleCharacterIds(['npc-1', 'dmpc'], hidden, true), ['npc-1', 'dmpc']);
  assert.deepEqual(visibleCharacterIds(undefined, hidden, false), []);
});

test('a control grant does not name a hidden character to the players', () => {
  // The dashboard renders "handed over by …" rows from controlGrants, and
  // that map is readable by every member — filtering the roster alone
  // would have leaked the id straight back.
  const grants = { 'npc-1': 'p1', 'dmpc': 'p2' };
  const hidden = hiddenCharacterSet(CAMPAIGN);
  assert.deepEqual(visibleControlGrants(grants, hidden, false), { dmpc: 'p2' });
  assert.deepEqual(visibleControlGrants(grants, hidden, true), grants);
  assert.deepEqual(visibleControlGrants(null, hidden, false), {});
});

test('hiding every character leaves an empty roster, not an error', () => {
  const all = hiddenCharacterSet({ hiddenCharacterIds: ['npc-1', 'dmpc', 'hero-1', 'hero-2'] });
  assert.deepEqual(visibleRoster(MEMBERS, all, false), []);
  assert.equal(visibleRoster(MEMBERS, all, true).length, 4);
});

test('an empty member list is fine', () => {
  assert.deepEqual(visibleRoster([], new Set(), true), []);
});

// ── Who counts as the DM for visibility (0.8.315) ──────────────────────────
// 0.8.314 asked campaign.dmUid and nothing else, so a co-DM was handed the
// players' roster and could not see the NPCs they were running.

const CO_MEMBERS = [
  ...MEMBERS,
  { uid: 'co', username: 'Co', role: 'co-dm', characterIds: [] },
  { uid: 'ghost', username: 'Ghost', role: 'spectator', characterIds: [] },
];
const OWNED = { dmUid: 'dm' };

test('the owner and a co-DM both count as the DM for visibility', () => {
  assert.equal(isRosterDm(OWNED, 'dm', CO_MEMBERS), true);
  assert.equal(isRosterDm(OWNED, 'co', CO_MEMBERS), true);
  assert.equal(isRosterDm(OWNED, 'p1', CO_MEMBERS), false);
  assert.equal(isRosterDm(OWNED, 'ghost', CO_MEMBERS), false);
});

test('a co-DM sees the hidden rows the players do not', () => {
  const hidden = hiddenCharacterSet(CAMPAIGN);
  const rows = visibleRoster(CO_MEMBERS, hidden, isRosterDm(OWNED, 'co', CO_MEMBERS));
  assert.ok(rows.some(r => r.charId === 'npc-1' && r.hidden), 'the NPC is there, flagged');
  const playerRows = visibleRoster(CO_MEMBERS, hidden, isRosterDm(OWNED, 'p1', CO_MEMBERS));
  assert.ok(playerRows.every(r => r.charId !== 'npc-1'));
});

test('the DM test is defensive about the shapes it is handed', () => {
  assert.equal(isRosterDm(OWNED, null, CO_MEMBERS), false, 'signed out is never the DM');
  assert.equal(isRosterDm(null, 'p1', CO_MEMBERS), false, 'no campaign, no dm role');
  assert.equal(isRosterDm(null, 'dm', CO_MEMBERS), true,
    'the member row alone is enough — the role is what the rules test too');
  assert.equal(isRosterDm(OWNED, 'dm', null), true, 'members not loaded yet: the owner still is');
  assert.equal(isRosterDm(OWNED, 'co', null), false, 'without members a co-DM cannot be proven');
  assert.equal(isRosterDm({ dmUid: null }, 'dm', []), false);
});

// ── The initiative list (0.8.315) ──────────────────────────────────────────

const COMBATANTS = [
  { id: 'a', charId: 'hero-1', name: 'Kaeltor' },
  { id: 'b', charId: 'npc-1', name: 'Secret NPC' },
  { id: 'c', charId: null, name: 'Goblin' },
  { id: 'd', name: 'Goblin 2' },
];

test('a hidden character has no initiative row on the players side', () => {
  const hidden = hiddenCharacterSet(CAMPAIGN);
  assert.deepEqual(
    omitHiddenCombatants(COMBATANTS, hidden, false).map(c => c.id),
    ['a', 'c', 'd'],
    'the row is dropped, not masked — "???" still says somebody is there');
  assert.deepEqual(
    omitHiddenCombatants(COMBATANTS, hidden, true).map(c => c.id),
    ['a', 'b', 'c', 'd'],
    'the DM keeps the whole order');
});

test('monsters and un-linked rows are never touched', () => {
  const all = hiddenCharacterSet({ hiddenCharacterIds: ['npc-1', 'hero-1'] });
  assert.deepEqual(omitHiddenCombatants(COMBATANTS, all, false).map(c => c.id), ['c', 'd']);
});

test('nothing hidden, nothing to do', () => {
  assert.deepEqual(omitHiddenCombatants(COMBATANTS, new Set(), false).length, 4);
  assert.deepEqual(omitHiddenCombatants(null, hiddenCharacterSet(CAMPAIGN), false), []);
  assert.deepEqual(omitHiddenCombatants(undefined, new Set(), true), []);
});

// ── The owner exception (0.8.315 fix round) ────────────────────────────────
// Hiding a character means "the rest of the table does not see it". Taking it
// away from the person who OWNS it leaves them with no row and no token.

const OWNED_ROWS = [
  { id: 'a', charId: 'hero-1', ownerId: 'p1', name: 'Kaeltor' },
  { id: 'b', charId: 'npc-1', ownerId: 'dm', name: 'Secret NPC' },
  { id: 'c', charId: 'hero-2', ownerId: 'p2', name: 'Edda' },
];

test("a player whose own character the DM hid keeps their initiative row", () => {
  const hidden = hiddenCharacterSet({ hiddenCharacterIds: ['hero-1', 'npc-1'] });
  assert.deepEqual(
    omitHiddenCombatants(OWNED_ROWS, hidden, false, 'p1').map(r => r.id),
    ['a', 'c'],
    'p1 keeps their own hidden character and still does not see the NPC');
  assert.deepEqual(
    omitHiddenCombatants(OWNED_ROWS, hidden, false, 'p2').map(r => r.id),
    ['c'],
    'p2 sees neither');
  assert.deepEqual(
    omitHiddenCombatants(OWNED_ROWS, hidden, true, 'p2').map(r => r.id),
    ['a', 'b', 'c'],
    'the DM keeps the whole order');
});

test('no viewer, or a row with no owner, falls back to dropping the row', () => {
  const hidden = hiddenCharacterSet({ hiddenCharacterIds: ['hero-1'] });
  assert.deepEqual(omitHiddenCombatants(OWNED_ROWS, hidden, false).map(r => r.id), ['b', 'c']);
  assert.deepEqual(omitHiddenCombatants(OWNED_ROWS, hidden, false, '').map(r => r.id), ['b', 'c']);
  assert.deepEqual(
    omitHiddenCombatants([{ id: 'x', charId: 'hero-1' }], hidden, false, 'p1').map(r => r.id),
    [],
    'a row that does not say who owns it cannot claim the exception');
});

test('an undefined hidden set is a pass-through, not a crash', () => {
  assert.deepEqual(omitHiddenCombatants(OWNED_ROWS, undefined, false, 'p1'), OWNED_ROWS);
  assert.deepEqual(omitHiddenCombatants(OWNED_ROWS, null, false), OWNED_ROWS);
});
