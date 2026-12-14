/**
 * 0.8.314, lane 3 — adversarial probes against the delay claims for release 0.8.314.
 *
 * fix-0.8.314-delay.test.ts already pins: resume with a full budget, lapse on the delayer's own
 * initiative, "every round after that", no survival of an EndEncounter(victory) or a ShortRest, the
 * potion/Second Wind refusal while delaying, and the "Act now" wording in the refusal.
 *
 * This file goes after the corners that test doesn't reach: the exact re-insertion point in the order
 * array, Delay/Ready interplay, a monster forced to delay (the brain never chooses it on its own), the
 * delayer sitting LAST in the order (the round rolls over right after it delays), retreat/wipe (not just
 * victory) clearing the flag, resuming restoring the potion/Second Wind path, and First Aid administered
 * BY another creature reaching a delaying target.
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { encounter, ev, evs, monster, pc, power, runner } from './harness.js';

const three = () => encounter({ combatants: [
  pc('hero', { initiativeBonus: 10 }),
  monster('orc', { pos: { x: 6, y: 2, elev: 0 }, initiativeBonus: 5 }),
  monster('goblin', { pos: { x: 8, y: 2, elev: 0 }, initiativeBonus: 1 }),
] });

const minorSelf = power({
  id: 'pw-minor-self', name: 'Focus', kind: 'utility', action: 'minor', usage: { kind: 'atWill' },
  targets: { count: 'one', filter: 'self' }, effect: [],
});

describe('Delay — order re-insertion (0.8.314 lane 3)', () => {
  it('the resumed delayer lands directly before the creature that was up next, in the order array itself', () => {
    const r = runner(three());
    r.start();
    r.do({ type: 'Delay', actorId: 'hero' });      // order stays [hero, orc, goblin]; turn moves to orc
    r.endTurn();                                    // orc ends; goblin's turn starts
    assert.equal(r.turn(), 'goblin');
    r.do({ type: 'ResumeDelayed', actorId: 'hero' });
    // THEN — hero is spliced in immediately before goblin (the creature whose turn was interrupted),
    // and orc (whose turn already completed) stays ahead of it.
    assert.deepEqual(r.state.order, ['orc', 'hero', 'goblin']);
    assert.equal(r.turn(), 'hero');
  });
});

describe('Delay + Ready interplay (0.8.314 lane 3)', () => {
  it('a creature that has already readied an action (spent its standard) cannot then delay', () => {
    const r = runner(encounter({ combatants: [
      pc('hero', { initiativeBonus: 10, powers: [minorSelf] }),
      monster('orc', { pos: { x: 6, y: 2, elev: 0 }, initiativeBonus: 0 }),
    ] }));
    r.start();
    r.do({ type: 'Ready', actorId: 'hero', trigger: 'enemyMoves', powerId: minorSelf.id });
    const leg = r.check({ type: 'Delay', actorId: 'hero' });
    assert.equal(leg.legal, false, 'readying is an action taken — RC p.240 forbids delaying afterwards');
    assert.ok(leg.reasons.some(x => /delay before taking any action/.test(x)), leg.reasons.join('; '));
  });

  it('a delaying creature cannot ready an action — it must resume first', () => {
    const r = runner(encounter({ combatants: [
      pc('hero', { initiativeBonus: 10, powers: [minorSelf] }),
      monster('orc', { pos: { x: 6, y: 2, elev: 0 }, initiativeBonus: 0 }),
    ] }));
    r.start();
    r.do({ type: 'Delay', actorId: 'hero' });
    const leg = r.check({ type: 'Ready', actorId: 'hero', trigger: 'enemyMoves', powerId: minorSelf.id });
    assert.equal(leg.legal, false);
    assert.ok(leg.reasons.some(x => /delaying/.test(x)), leg.reasons.join('; '));
  });

  it('a delayer that resumes can ready normally on its resumed (full-budget) turn', () => {
    const r = runner(encounter({ combatants: [
      pc('hero', { initiativeBonus: 10, powers: [minorSelf] }),
      monster('orc', { pos: { x: 6, y: 2, elev: 0 }, initiativeBonus: 5 }),
      monster('goblin', { pos: { x: 8, y: 2, elev: 0 }, initiativeBonus: 1 }),
    ] }));
    r.start();
    r.do({ type: 'Delay', actorId: 'hero' });
    r.endTurn();
    r.do({ type: 'ResumeDelayed', actorId: 'hero' });
    const leg = r.check({ type: 'Ready', actorId: 'hero', trigger: 'enemyMoves', powerId: minorSelf.id });
    assert.equal(leg.legal, true, leg.reasons.join('; '));
    r.do({ type: 'Ready', actorId: 'hero', trigger: 'enemyMoves', powerId: minorSelf.id });
    assert.equal(r.at('hero').actions.standard, 0, 'the readied action spends the resumed turn\'s standard');
  });
});

describe('a monster forced to delay (0.8.314 lane 3 — the brain never chooses this on its own)', () => {
  it('a monster can be made to delay and resumes exactly like a PC', () => {
    const r = runner(three());
    r.start();
    // The brain drives monsters through proving/brain.ts and never emits a Delay command (confirmed:
    // no 'Delay' literal anywhere in brain.ts) — but nothing at the engine layer refuses one issued
    // directly, so a DM tool or a future brain change could still use it.
    assert.equal(r.turn(), 'hero');
    r.endTurn();
    assert.equal(r.turn(), 'orc');
    const leg = r.check({ type: 'Delay', actorId: 'orc' });
    assert.equal(leg.legal, true, leg.reasons.join('; '));
    r.do({ type: 'Delay', actorId: 'orc' });
    assert.equal(r.at('orc').actions.delaying, true);
    assert.equal(r.turn(), 'goblin');
    r.do({ type: 'ResumeDelayed', actorId: 'orc' });
    assert.equal(r.turn(), 'orc');
    assert.equal(r.at('orc').actions.delaying, false);
    // …and the "automatic side" (whatever drives it) can still act with a full budget: an ordinary
    // command is legal again, not refused for a delay the resume already cleared.
    assert.equal(r.at('orc').actions.standard, 1);
    const leg2 = r.check({ type: 'TotalDefense', actorId: 'orc' });
    assert.equal(leg2.legal, true, leg2.reasons.join('; '));
  });

  it('a monster that delays and never resumes still gets a turn every round, same as a PC', () => {
    const r = runner(three());
    r.start();
    r.endTurn(); // orc's turn
    r.do({ type: 'Delay', actorId: 'orc' });
    const starts: string[] = [];
    for (let i = 0; i < 9; i += 1) {
      const id = r.turn();
      if (id) starts.push(id);
      r.endTurn();
    }
    assert.equal(starts.filter(x => x === 'orc').length, 3, starts.join(','));
  });
});

describe('the delayer sitting LAST in the order (0.8.314 lane 3 — round boundary)', () => {
  it('the round rolls over cleanly right after the last-in-order creature delays, and its own lapsed turn arrives correctly in the new round', () => {
    const r = runner(three()); // goblin (initiative 1) is last
    r.start();
    r.endTurn(); // hero -> orc
    assert.equal(r.turn(), 'orc');
    r.endTurn(); // orc -> goblin
    assert.equal(r.turn(), 'goblin');
    assert.equal(r.state.round, 1);
    r.do({ type: 'Delay', actorId: 'goblin' });
    // THEN — the round rolls straight to round 2, hero's slot, with no extra/missing turn.
    assert.equal(r.state.round, 2);
    assert.equal(r.turn(), 'hero');
    // WHEN — round 2 plays out to goblin's own slot again, still delaying.
    r.endTurn(); // hero -> orc
    const events = r.endTurn(); // orc -> goblin: the lapse fires HERE, not at the round boundary itself
    // THEN
    assert.equal(r.state.round, 2, 'still round 2 — the lapse is not a second round rollover');
    assert.equal(r.turn(), 'goblin');
    assert.equal(r.at('goblin').actions.delaying, false);
    assert.ok(ev(events, 'TurnStarted').combatantId === 'goblin');
    assert.ok(evs(events, 'Note').some(n => /did not take the delayed turn before their initiative came up again and lost it/.test(n.text)), evs(events, 'Note').map(n => n.text).join(' | '));
  });
});

describe('delay cleared on retreat and on a wipe, not only on victory (0.8.314 lane 3)', () => {
  it('the Retreat command (party flees) clears every delaying flag', () => {
    const r = runner(three());
    r.start();
    r.do({ type: 'Delay', actorId: 'hero' });
    assert.equal(r.at('hero').actions.delaying, true);
    r.do({ type: 'Retreat', actorId: 'host' });
    assert.equal(r.at('hero').actions.delaying, false);
    assert.deepEqual(r.state.delayed, []);
  });

  it('EndEncounter(outcome: wipe) clears every delaying flag', () => {
    const r = runner(three());
    r.start();
    r.endTurn(); // hero -> orc, so the Delay below is legal
    r.do({ type: 'Delay', actorId: 'orc' }); // a monster delaying when the party is wiped
    assert.equal(r.at('orc').actions.delaying, true);
    r.do({ type: 'EndEncounter', actorId: 'host', outcome: 'wipe' });
    assert.equal(r.at('orc').actions.delaying, false);
    assert.deepEqual(r.state.delayed, []);
  });
});

describe('a delayer regains the potion/Second Wind path on resuming; First Aid from another creature still reaches it (0.8.314 lane 3)', () => {
  it('SecondWind and DrinkPotion, refused while delaying, are legal again on the resumed turn', () => {
    const state = encounter({ combatants: [
      pc('hero', { initiativeBonus: 10, maxHp: 30 }),
      monster('orc', { pos: { x: 6, y: 2, elev: 0 }, initiativeBonus: 5 }),
      monster('goblin', { pos: { x: 8, y: 2, elev: 0 }, initiativeBonus: 1 }),
    ] });
    state.combatants['hero'].hp = 10;
    state.combatants['hero'].consumables = [{ id: 'pot1', name: 'Potion of Healing', kind: 'potionHealing', amount: 10, uses: 1, inHand: true /* 0.8.317 r2: RC p.244 potion in hand */ }];
    const r = runner(state);
    r.start();
    r.do({ type: 'Delay', actorId: 'hero' });
    assert.equal(r.check({ type: 'SecondWind', actorId: 'hero' }).legal, false);
    assert.equal(r.check({ type: 'DrinkPotion', actorId: 'hero', consumableId: 'pot1' }).legal, false);
    // WHEN — the hero resumes on the orc's turn
    r.do({ type: 'ResumeDelayed', actorId: 'hero' });
    // THEN — both are legal again, on the resumed turn
    assert.equal(r.check({ type: 'SecondWind', actorId: 'hero' }).legal, true);
    const potionLeg = r.check({ type: 'DrinkPotion', actorId: 'hero', consumableId: 'pot1' });
    assert.equal(potionLeg.legal, true, potionLeg.reasons.join('; '));
  });

  it('First Aid administered BY another creature still reaches a delaying target, on the healer\'s own turn', () => {
    const r = runner(encounter({ combatants: [
      pc('hero', { initiativeBonus: 10, maxHp: 30, pos: { x: 3, y: 2, elev: 0 } }),
      pc('cleric', { id: 'cleric', initiativeBonus: 8, pos: { x: 4, y: 2, elev: 0 } }),
      monster('orc', { pos: { x: 6, y: 2, elev: 0 }, initiativeBonus: 0 }),
    ] }));
    r.start();
    r.do({ type: 'Delay', actorId: 'hero' });
    assert.equal(r.turn(), 'cleric');
    // THEN — the cleric administering first aid to the delaying hero is refused for nothing related to
    // the hero's delay: the actor-turn gate is about the CLERIC's own turn, never the target's.
    const leg = r.check({ type: 'FirstAid', actorId: 'cleric', targetId: 'hero', mode: 'secondWind' });
    assert.equal(leg.legal, true, leg.reasons.join('; '));
    assert.ok(!leg.reasons?.some?.(x => /delaying/.test(x)));
  });
});
