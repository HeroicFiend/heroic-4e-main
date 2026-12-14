/**
 * 0.8.367 (lane C, UXThwgYD): the turn bar over the campaign table's map — whose turn, the round, the DM's Next,
 * a player's End my turn on their own turn only — in a fight by hand and in a fight the table runs.
 *
 * Run: node --import tsx --test tests/unit/r367-c-turn-bar.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { readFileSync } from 'node:fs';
import { engineTurnBar, handTurnBar, turnBarWords } from '../../packages/client/src/utils/turnBar.js';

const enc = {
  active: true, round: 3, turnIndex: 1, turnSeq: 7,
  combatants: [
    { id: 'r1', name: 'Aldric', tokenId: 't1', type: 'pc', ownerId: 'uidP' },
    { id: 'r2', name: 'Goblin Cutter', tokenId: 't2', type: 'monster', ownerId: null },
    { id: 'r3', name: 'Lurker', tokenId: null, type: 'monster', isHidden: true },
  ],
};
const dm = { isDm: true, uid: 'uidDM' };
const player = { isDm: false, uid: 'uidP', ownedTokenIds: ['t1'] };

describe('turn bar — by hand', () => {
  it('every seat reads the turn by the name it is shown; the DM and players see the round', () => {
    const forDm = handTurnBar(enc, dm, id => ({ t1: 'Aldric', t2: 'Goblin Cutter' } as Record<string, string>)[id]);
    assert.equal(forDm?.name, 'Goblin Cutter');
    assert.equal(forDm?.round, 3);
    assert.equal(forDm?.turnSeq, 7, 'Next carries the order\'s turn counter (the Initiative list\'s stale guard)');
    assert.equal(forDm?.mine, false);
    // A player's screen holds the shown name on the token (an unnamed monster reads "Creature A").
    const forP = handTurnBar(enc, player, id => ({ t1: 'Aldric', t2: 'Creature A' } as Record<string, string>)[id]);
    assert.equal(forP?.name, 'Creature A');
    assert.equal(turnBarWords(forP!), "Creature A's turn");
    // A token this seat was not sent: never its true name.
    assert.equal(handTurnBar(enc, player, () => null)?.name, 'Another creature');
    // A hidden row with no token.
    assert.equal(handTurnBar({ ...enc, turnIndex: 2 }, player, () => null)?.name, 'Unknown creature');
    assert.equal(handTurnBar({ ...enc, turnIndex: 2 }, dm, () => null)?.name, 'Lurker');
  });
  it('End my turn is the player\'s own turn only', () => {
    const mine = handTurnBar({ ...enc, turnIndex: 0 }, player, () => 'Aldric');
    assert.equal(mine?.mine, true);
    assert.equal(turnBarWords(mine!), 'Your turn: Aldric');
    assert.equal(handTurnBar({ ...enc, turnIndex: 0 }, dm, () => 'Aldric')?.mine, false, 'the DM has Next, never End my turn');
    assert.equal(handTurnBar({ ...enc, active: false }, dm, () => null), null, 'no fight under way: no bar');
  });
});

describe('turn bar — a fight the table runs', () => {
  const view = { phase: 'combat', round: 2, turnId: 'gob', combatants: [{ id: 'gob', name: 'Goblin Cutter' }, { id: 'hero', name: 'Aldric' }] };
  it('names the engine\'s turn creature as this seat\'s view has it', () => {
    const m = engineTurnBar(view, false);
    assert.equal(m?.kind, 'engine');
    assert.equal(m?.name, 'Goblin Cutter');
    assert.equal(m?.round, 2);
    assert.equal(engineTurnBar({ ...view, turnId: 'unseen' }, false)?.name, 'Another creature');
    assert.equal(engineTurnBar({ ...view, phase: 'ended' }, false), null);
    assert.equal(engineTurnBar({ ...view, turnId: 'hero' }, true)?.mine, true);
  });
});

describe('the page wires it for both kinds of fight', () => {
  const src = readFileSync('packages/client/src/pages/VttPage.vue', 'utf8');
  it('Next: the list\'s own nextTurn by hand, the engine\'s EndTurn for the shown creature table-run', () => {
    assert.match(src, /initiative\.nextTurn\(\{ expectSeq: m\.turnSeq \?\? 0 \}\)/);
    assert.match(src, /tableEngine\.dmSend\(\{ type: 'EndTurn', actorId: m\.turnId \}\)/);
    assert.match(src, /<TableTurnBar v-if="turnBarModel"/);
    assert.match(src, /if \(isDelve\.value \|\| loading\.value\) return null;/);
  });
});
