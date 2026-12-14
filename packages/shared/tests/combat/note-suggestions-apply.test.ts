// Playable notes, step 3 (plans/proving-grounds/PLAYABLE-NOTES-PLAN.md): an offer read from a noted line applies
// through the engine's existing ApplyEffect command, with the power's user as the source and the log saying "by hand".
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { suggestFromNote, withClock } from '../../src/combat/noteSuggestions.js';
import { encounter, runner, pc, monster, evs } from './harness.js';
import type { Command } from '../../src/combat/types.js';

function table() {
  const r = runner(encounter({
    combatants: [
      pc('hero', { initiativeBonus: 30, pos: { x: 3, y: 3, elev: 0 } }),
      monster('foe', { initiativeBonus: 10, pos: { x: 4, y: 3, elev: 0 } }),
    ],
  }));
  r.start();
  return r;
}
const byHand = (targetId: string, text: string, i = 0, actorId: string | 'host' = 'hero'): Command => {
  const s = suggestFromNote(text)[i];
  assert.ok(s, `an offer for: ${text}`);
  return { type: 'ApplyEffect', actorId, targetId, effect: s.needsClock ? withClock(s, 'saveEnds') : s.effect, sourceId: 'hero', label: 'by hand: Test Power' };
};

test('a condition offer lands on the chosen creature on its printed clock, and the log says by hand', () => {
  const r = table();
  const events = r.do(byHand('foe', 'If the target is bloodied, it is dazed (save ends).'));
  const dazed = r.at('foe').conditions.find(c => c.kind === 'dazed');
  assert.ok(dazed, 'the foe is dazed');
  assert.equal(dazed!.duration.kind, 'saveEnds');
  assert.ok(evs(events, 'Note').some(n => /^By hand — Test Power: .* → /.test(n.text)), 'the log names the hand');
});

test('a clockless condition takes the clock the player picked', () => {
  const r = table();
  r.do(byHand('foe', 'the target is slowed'));
  assert.equal(r.at('foe').conditions.find(c => c.kind === 'slowed')?.duration.kind, 'saveEnds');
});

test('a damage offer rolls with the user\'s numbers against the chosen creature', () => {
  const r = table();
  const before = r.at('foe').hp;
  r.die(6, 4);
  r.do(byHand('foe', 'If it cannot do so, it takes another 5 psychic damage'));
  assert.equal(before - r.at('foe').hp, 5);
});

test('a heal offer spends nothing and heals the surge value', () => {
  const r = table();
  const hero = r.at('hero');
  r.do({ type: 'SetHp', actorId: 'host', targetId: 'hero', hp: hero.maxHp - 20 });
  const surges = r.at('hero').surges;
  r.do(byHand('hero', 'Each ally within 5 squares of you regains hit points as if he or she had spent a healing surge.'));
  assert.ok(r.at('hero').hp > hero.maxHp - 20, 'healed');
  assert.equal(r.at('hero').surges, surges, 'no surge spent');
});

test('a forced-movement offer moves the creature or opens the user\'s square pick', () => {
  const r = table();
  const from = { ...r.at('foe').pos };
  const res = r.tryDo(byHand('foe', 'you can push the enemy 2 squares'));
  assert.equal(res.legality.legal, true, res.legality.reasons.join('; '));
  const moved = r.at('foe').pos.x !== from.x || r.at('foe').pos.y !== from.y;
  const asked = r.state.pendingDecisions.some(d => d.forId === 'hero');
  assert.ok(moved || asked, 'the push happened or the seat is asked where');
});
