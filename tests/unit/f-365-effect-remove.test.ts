/**
 * 0.8.365 (lane F, item 7d — left by lane K2): a player who stops sustaining a power had its conditions left on the
 * monsters (a player cannot write a monster's token). The removal goes through the effect relay: an 'effect' prompt with
 * `op: 'remove'`, as strict as the rest — only the sender's own creature's source (firestore.rules `effectRemoverOk`: the
 * writer owns the `whose` token and it bears the `source` name), and the landing tab takes off only an effect of that id
 * this source put there (relayLanding 'remove-effect'). The emulator checks are in scripts/check-vtt-rules.mjs.
 *
 * Run: node --import tsx --test tests/unit/f-365-effect-remove.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { effectRemoveRelay, relayKeysRefused, relayLanding, type RelayPrompt } from '../../packages/client/src/utils/tableRelay.js';

const RULES = readFileSync(new URL('../../firestore.rules', import.meta.url), 'utf8');
const VTT = readFileSync(new URL('../../packages/client/src/pages/VttPage.vue', import.meta.url), 'utf8');

const tokens = [
  { id: 'tOgre', name: 'Ogre', x: 5, y: 5, ownerId: 'dm', activeConditions: [{ conditionId: 'immobilized', source: 'Vera' }, { conditionId: 'slowed', source: 'Ryn' }] },
  { id: 'tVera', name: 'Vera', x: 4, y: 5, ownerId: 'p1', characterId: 'c1' },
  { id: 'tRyn', name: 'Ryn', x: 3, y: 5, ownerId: 'p2', characterId: 'c2' },
];
const prompt = (b: Record<string, unknown>): RelayPrompt => ({ ...b, createdAt: 'now' } as unknown as RelayPrompt);

test('the body carries only the keys the rules take, op remove, the sender\'s own token and name', () => {
  const b = effectRemoveRelay({ fromUid: 'p1', fromName: 'Vera', tokenId: 'tOgre', tokenName: 'Ogre', conditionId: 'immobilized', source: 'Vera', whose: 'tVera' });
  assert.deepEqual(relayKeysRefused(b), []);
  assert.equal(b.op, 'remove');
  assert.equal(b.whose, 'tVera');
  assert.equal(b.toUid, 'table-dms');
});

test('the landing tab takes off the sender\'s own effect, and nothing else', () => {
  const mine = effectRemoveRelay({ fromUid: 'p1', fromName: 'Vera', tokenId: 'tOgre', tokenName: 'Ogre', conditionId: 'immobilized', source: 'Vera', whose: 'tVera' });
  assert.deepEqual(relayLanding(prompt(mine), tokens), { ok: true, action: { kind: 'remove-effect', tokenId: 'tOgre', conditionId: 'immobilized', source: 'Vera' } });
  // Another hero's condition, named as that hero from the sender's own token: refused (the name is not the token's).
  const asRyn = effectRemoveRelay({ fromUid: 'p1', fromName: 'Vera', tokenId: 'tOgre', tokenName: 'Ogre', conditionId: 'slowed', source: 'Ryn', whose: 'tVera' });
  assert.equal(relayLanding(prompt(asRyn), tokens).ok, false);
  // Another player's token as `whose`: refused.
  const viaRyn = effectRemoveRelay({ fromUid: 'p1', fromName: 'Ryn', tokenId: 'tOgre', tokenName: 'Ogre', conditionId: 'slowed', source: 'Ryn', whose: 'tRyn' });
  assert.equal(relayLanding(prompt(viaRyn), tokens).ok, false);
  // Nothing of that id from this source on the token: refused.
  const none = effectRemoveRelay({ fromUid: 'p1', fromName: 'Vera', tokenId: 'tOgre', tokenName: 'Ogre', conditionId: 'slowed', source: 'Vera', whose: 'tVera' });
  assert.equal(relayLanding(prompt(none), tokens).ok, false);
  // An op the table does not know: refused.
  assert.equal(relayLanding(prompt({ ...mine, op: 'erase' }), tokens).ok, false);
});

test('the rules hold the same line, and a lapsed sustain sends it for a creature this seat may not write', () => {
  assert.match(RULES, /&& \(!\('op' in d\) \|\| \(d\.op == 'remove' && effectRemoverOk\(d\)\)\)/);
  assert.match(RULES, /mine\.get\('ownerId', ''\) == request\.auth\.uid && mine\.get\('name', ''\) == d\.source/);
  assert.match(VTT, /else if \(me\) void relayEffectRemoval\(t, me, c\.conditionId\);/);
  assert.match(VTT, /if \(verdict\.ok && verdict\.action\.kind === 'remove-effect'\) \{/);
});
