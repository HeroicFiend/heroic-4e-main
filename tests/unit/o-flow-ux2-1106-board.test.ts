/**
 * 0.8.353 (lane O-FLOW-UX2, item 7): the Gauntlet board heroKey reconcile's rules (scripts/board-herokey-lib-1106.mjs;
 * the script board-herokey-reconcile-1106.mjs is a dry run unless the maintainer passes --apply).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
// @ts-expect-error — a plain .mjs script library (no types)
import { decideHeroKey, rosterKey, boardRows, sourceKey } from '../../scripts/board-herokey-lib-1106.mjs';
import { heroKeyFor, heroKeyOf } from '../../packages/shared/src/proving/boardBest1105.ts';

const members = [{ name: 'Ayla', className: 'Rogue' }, { name: 'Bren', className: 'Fighter' }];

test('the key is the one the server stamps since 0.8.351', () => {
  assert.equal(sourceKey(['b', 'a']), heroKeyFor({ hostUid: 'h', members, sourceCharIds: ['a', 'b'] }));
  assert.equal(rosterKey('h', members), heroKeyOf({ hostUid: 'h', members } as never), 'the unstamped row\'s key is the board\'s');
});

test('already stamped: left alone; clones that still exist: exact', () => {
  assert.deepEqual(decideHeroKey({ members, heroKey: 'c:x' }, null, []), { kind: 'stamped' });
  const clones = [{ name: 'Ayla', className: 'Rogue', sourceCharId: 'A1' }, { name: 'Bren', className: 'Fighter', sourceCharId: 'B1' }];
  assert.deepEqual(decideHeroKey({ members }, clones, []), { kind: 'clones', heroKey: 'c:A1+B1' });
});

test('by name: one saved hero per member (class breaks a tie), else ambiguous; a missing name is unmatched', () => {
  const saved = [{ id: 'A1', name: 'Ayla', className: 'Rogue' }, { id: 'B1', name: ' bren ', className: 'Fighter' }, { id: 'B2', name: 'Bren', className: 'Wizard' }];
  assert.deepEqual(decideHeroKey({ members }, null, saved), { kind: 'names', heroKey: 'c:A1+B1' });
  assert.deepEqual(decideHeroKey({ members }, null, [...saved, { id: 'A2', name: 'Ayla', className: 'Rogue' }]), { kind: 'ambiguous' });
  assert.deepEqual(decideHeroKey({ members }, null, saved.slice(1)), { kind: 'unmatched' });
  assert.deepEqual(decideHeroKey({ members: [] }, null, saved), { kind: 'empty' });
  // Clones gone (or one without its source): the names decide.
  assert.equal(decideHeroKey({ members }, [{ name: 'Ayla', className: 'Rogue', sourceCharId: null }], saved).kind, 'names');
});

test('board rows: a renamed hero\'s two rows become one once both carry the same saved character', () => {
  const rows = [
    { weekId: 'W1', tier: 'veteran', solo: true, hostUid: 'h', members: [{ name: 'Ayla', className: 'Rogue' }], newKey: 'c:A1' },
    { weekId: 'W1', tier: 'veteran', solo: true, hostUid: 'h', members: [{ name: 'Ayla the Bold', className: 'Rogue' }], heroKey: 'c:A1' },
  ];
  assert.equal(boardRows(rows, (e: { heroKey?: string; hostUid: string; members: typeof members }) => e.heroKey || rosterKey(e.hostUid, e.members)), 2);
  assert.equal(boardRows(rows, (e: { heroKey?: string; newKey?: string; hostUid: string; members: typeof members }) => e.heroKey || e.newKey || rosterKey(e.hostUid, e.members)), 1);
});

test('the script is a dry run unless --apply, and writes only heroKey', () => {
  const s = readFileSync(new URL('../../scripts/board-herokey-reconcile-1106.mjs', import.meta.url), 'utf8');
  assert.match(s, /const APPLY = process\.argv\.includes\('--apply'\);/);
  assert.match(s, /if \(!APPLY\) \{[\s\S]*?process\.exit\(0\);/);
  assert.match(s, /batch\.update\(w\.ref, \{ heroKey: w\.heroKey \}\)/);
  assert.equal((s.match(/(?:batch|ref|doc\([^)]*\))\.(?:update|set|delete|create)\(/g) ?? []).length, 1, 'one Firestore write call in the whole script');
  assert.ok(!/\.recursiveDelete\(|\.add\(\{/.test(s));
});
