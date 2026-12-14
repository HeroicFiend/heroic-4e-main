import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  hiddenCharacterSet, visibleRoster, visibleCharacterIds, visibleControlGrants,
} from '../../packages/client/src/utils/campaignRoster.ts';

/**
 * Lane 6 adversarial probe for claim 4 (visibleRoster). The lane's own
 * campaign-roster-hidden.test.ts is thorough; these fill three specific
 * gaps named in the QA brief that weren't spelled out as their own
 * assertions there.
 */

const MEMBERS = [
  { uid: 'dm', username: 'Aldric', role: 'dm', characterIds: ['npc-1', 'dmpc'] },
  { uid: 'p1', username: 'shale', role: 'player', characterIds: ['hero-1'] },
];

test('a hidden id that names no member characterId is simply ignored (no crash, no phantom row)', () => {
  const hidden = hiddenCharacterSet({ hiddenCharacterIds: ['ghost-id-not-on-any-member'] });
  const rowsPlayer = visibleRoster(MEMBERS, hidden, false);
  const rowsDm = visibleRoster(MEMBERS, hidden, true);
  // Every real character still shows; the DM view does NOT gain a
  // phantom "ghost-id" row just because it's in the hidden list.
  assert.deepEqual(rowsPlayer.map(r => r.charId), ['npc-1', 'dmpc', 'hero-1']);
  assert.deepEqual(rowsDm.map(r => r.charId), ['npc-1', 'dmpc', 'hero-1']);
  assert.ok(!rowsDm.some(r => r.charId === 'ghost-id-not-on-any-member'));
});

test('visibleCharacterIds: a hidden id absent from the array is a no-op', () => {
  const hidden = hiddenCharacterSet({ hiddenCharacterIds: ['ghost-id'] });
  assert.deepEqual(visibleCharacterIds(['hero-1', 'hero-2'], hidden, false), ['hero-1', 'hero-2']);
});

test('visibleControlGrants: a hidden id with no grant entry is a no-op', () => {
  const hidden = hiddenCharacterSet({ hiddenCharacterIds: ['ghost-id'] });
  assert.deepEqual(visibleControlGrants({ 'hero-1': 'p1' }, hidden, false), { 'hero-1': 'p1' });
});

test('an old campaign doc with hiddenCharacterIds entirely undefined: everything visible, no throw', () => {
  const oldDoc = { name: 'Legacy Campaign' } as { hiddenCharacterIds?: readonly string[] | null };
  let threw = false;
  let hidden: ReadonlySet<string> = new Set();
  try {
    hidden = hiddenCharacterSet(oldDoc);
  } catch { threw = true; }
  assert.equal(threw, false);
  assert.equal(hidden.size, 0);
  assert.deepEqual(
    visibleRoster(MEMBERS, hidden, false).map(r => r.charId),
    ['npc-1', 'dmpc', 'hero-1'],
  );
});

test('a member object entirely missing characterIds (not just empty) does not throw', () => {
  const weird = [{ uid: 'x', username: 'X' } as { uid: string; username: string; characterIds?: readonly string[] }];
  let threw = false;
  let rows: unknown[] = [];
  try {
    rows = visibleRoster(weird as never, new Set(), false);
  } catch { threw = true; }
  assert.equal(threw, false);
  assert.deepEqual(rows, []);
});

test('the members array itself is undefined/null: no throw, empty roster', () => {
  assert.deepEqual(visibleRoster(undefined as never, new Set(), false), []);
  assert.deepEqual(visibleRoster(null as never, new Set(), true), []);
});
