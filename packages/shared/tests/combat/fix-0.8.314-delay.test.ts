/**
 * 0.8.314 — DeNxP0iGUaXhYs3ohZnr: "Locust is always skipping his turn" after he delayed
 * once, and "seems to be able to spend surges without reason during the fight".
 *
 * RC p.241, Delay:
 *  - "Returning to the Initiative Order: After any turn has been completed, the creature can step back
 *     into the initiative order and take its turn."
 *  - "Losing a Delayed Turn: If the creature doesn't take its delayed turn before its initiative comes
 *     back up in the order, it loses the delayed turn, and its initiative remains where it was."
 *
 * The delayed turn lapses; the turn whose initiative has just come up is a NEW turn and it is taken.
 * A delay never survives the encounter or a rest, and a delaying creature is not acting — the heal
 * paths that hide behind "it is not X's turn" for everyone else are refused it too.
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { cell, encounter, ev, evs, monster, pathTo, pc, runner } from './harness.js';

const three = () => encounter({ combatants: [
  pc('hero', { initiativeBonus: 10 }),
  monster('orc', { pos: { x: 6, y: 2, elev: 0 }, initiativeBonus: 5 }),
  monster('goblin', { pos: { x: 8, y: 2, elev: 0 }, initiativeBonus: 1 }),
] });

describe('Delay (0.8.314)', () => {
  it('a delayer can act after any other creature\'s turn has ended (RC p.241)', () => {
    // GIVEN
    const r = runner(three());
    r.start();
    r.do({ type: 'Delay', actorId: 'hero' });
    assert.equal(r.turn(), 'orc');
    // WHEN — the orc's turn ends and the hero steps back in
    r.endTurn();
    r.do({ type: 'ResumeDelayed', actorId: 'hero' });
    // THEN
    assert.equal(r.turn(), 'hero');
    assert.equal(r.at('hero').actions.delaying, false);
    assert.equal(r.state.delayed.includes('hero'), false);
    // …with a full budget: this is the delayed turn, not a fragment of one.
    assert.equal(r.at('hero').actions.standard, 1);
  });

  it('the delayed turn lapses when the delayer\'s own initiative comes round, and it takes that turn', () => {
    // GIVEN — the hero delays in round 1 and never presses Act now
    const r = runner(three());
    r.start();
    r.do({ type: 'Delay', actorId: 'hero' });
    assert.equal(r.at('hero').actions.delaying, true);
    // WHEN — the rest of round 1 plays out and round 2 reaches the hero's slot
    r.endTurn();                       // orc
    const events = r.endTurn();        // goblin → round 2 → the hero's initiative
    // THEN — no permanent skip: the flag is gone and the hero is up
    assert.equal(r.state.round, 2);
    assert.equal(r.turn(), 'hero');
    assert.equal(r.at('hero').actions.delaying, false);
    assert.equal(r.state.delayed.includes('hero'), false);
    assert.equal(ev(events, 'TurnStarted').combatantId, 'hero');
    assert.equal(r.at('hero').actions.standard, 1);
    assert.ok(evs(events, 'Note').some(n => /did not take the delayed turn before their initiative came up again and lost it/.test(n.text)));
  });

  it('a delayer that never resumes still takes a turn every round after that', () => {
    // GIVEN
    const r = runner(three());
    r.start();
    r.do({ type: 'Delay', actorId: 'hero' });
    // WHEN — three more rounds go by
    const starts: string[] = [];
    for (let i = 0; i < 9; i += 1) {
      const id = r.turn();
      if (id) starts.push(id);
      r.endTurn();
    }
    // THEN — the hero is in the order every round, not stepped over
    assert.equal(starts.filter(x => x === 'hero').length, 3, starts.join(','));
  });

  it('a delay does not survive the encounter', () => {
    // GIVEN
    const r = runner(three());
    r.start();
    r.do({ type: 'Delay', actorId: 'hero' });
    assert.equal(r.at('hero').actions.delaying, true);
    // WHEN
    r.do({ type: 'EndEncounter', actorId: 'host', outcome: 'victory' });
    // THEN
    assert.equal(r.at('hero').actions.delaying, false);
    assert.deepEqual(r.state.delayed, []);
  });

  it('a delay does not survive a short rest', () => {
    // GIVEN
    const r = runner(three());
    r.start();
    r.do({ type: 'Delay', actorId: 'hero' });
    // WHEN
    r.do({ type: 'EndEncounter', actorId: 'host', outcome: 'victory' });
    r.do({ type: 'ShortRest', actorId: 'host' });
    // THEN
    assert.equal(r.at('hero').actions.delaying, false);
    assert.deepEqual(r.state.delayed, []);
  });

  it('a delaying creature is not acting: Second Wind and a potion are refused', () => {
    // GIVEN — a wounded hero with a potion on its belt
    const state = encounter({ combatants: [
      pc('hero', { initiativeBonus: 10, maxHp: 30 }),
      monster('orc', { pos: { x: 6, y: 2, elev: 0 }, initiativeBonus: 5 }),
    ] });
    state.combatants['hero'].hp = 10;
    state.combatants['hero'].consumables = [{ id: 'pot1', name: 'Potion of Healing', kind: 'potionHealing', amount: 10, uses: 1 }];
    const r = runner(state);
    r.start();
    r.do({ type: 'Delay', actorId: 'hero' });
    // WHEN / THEN
    const sw = r.check({ type: 'SecondWind', actorId: 'hero' });
    assert.equal(sw.legal, false);
    assert.ok(sw.reasons.some(x => /delaying/.test(x)), sw.reasons.join('; '));
    const potion = r.check({ type: 'DrinkPotion', actorId: 'hero', consumableId: 'pot1' });
    assert.equal(potion.legal, false);
    assert.ok(potion.reasons.some(x => /delaying/.test(x)), potion.reasons.join('; '));
    // …and the surge is still there.
    assert.equal(r.at('hero').surges, 11);
  });

  it('a FREE-cost Second Wind is refused too (it skips actorTurnCheck entirely)', () => {
    // GIVEN — a dwarf-ish hero whose Second Wind costs a free action
    const state = encounter({ combatants: [
      pc('hero', { initiativeBonus: 10, maxHp: 30, passives: { secondWindAction: 'free' } }),
      monster('orc', { pos: { x: 6, y: 2, elev: 0 }, initiativeBonus: 5 }),
    ] });
    state.combatants['hero'].hp = 10;
    const r = runner(state);
    r.start();
    // …it is legal on its own turn, free.
    assert.equal(r.check({ type: 'SecondWind', actorId: 'hero' }).legal, true);
    // WHEN
    r.do({ type: 'Delay', actorId: 'hero' });
    // THEN — the free path has its own gate; without it the delayer could heal all fight.
    const leg = r.check({ type: 'SecondWind', actorId: 'hero' });
    assert.equal(leg.legal, false);
    assert.ok(leg.reasons.some(x => /delaying/.test(x)), leg.reasons.join('; '));
  });

  it('a delaying creature still takes opportunity attacks and immediate interrupts, and can still resume', () => {
    // GIVEN — the hero delays with an enemy in reach
    const r = runner(encounter({ options: { autoPlayerReactions: true }, combatants: [
      pc('hero', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 20 }),
      monster('orc', { pos: { x: 4, y: 2, elev: 0 }, initiativeBonus: 5, maxHp: 60 }),
      monster('goblin', { pos: { x: 9, y: 2, elev: 0 }, initiativeBonus: 1, maxHp: 60 }),
    ] }));
    r.start();
    r.do({ type: 'Delay', actorId: 'hero' });
    assert.equal(r.turn(), 'orc');
    // WHEN — the orc walks out of reach on its own turn
    r.d20(18);
    const events = r.do({ type: 'Move', actorId: 'orc', path: pathTo(cell(4, 2), cell(7, 2)), mode: 'walk' });
    // THEN — the delay does not bar a reaction: an opportunity action is not the delayer acting on a turn.
    assert.ok(evs(events, 'OAProvoked').some(e => e.byId === 'hero'), 'the delayer is still offered its OA');
    assert.ok(evs(events, 'OATaken').some(e => e.attackerId === 'hero'), evs(events, 'OADeclined').map(e => e.attackerId).join(','));
    // …and the delay is intact afterwards, so Act now still works.
    assert.equal(r.at('hero').actions.delaying, true);
    r.endTurn();
    r.do({ type: 'ResumeDelayed', actorId: 'hero' });
    assert.equal(r.turn(), 'hero');
    assert.equal(r.at('hero').actions.delaying, false);
  });

  it('the refusal names the way out', () => {
    const r = runner(three());
    r.start();
    r.do({ type: 'Delay', actorId: 'hero' });
    const leg = r.check({ type: 'TotalDefense', actorId: 'hero' });
    assert.equal(leg.legal, false);
    assert.ok(leg.reasons.some(x => /Act now/.test(x)), leg.reasons.join('; '));
  });
});
