/**
 * Gap hunt pass69 — probe 3: marks and the Fighter's Combat Challenge.
 *
 * The fighter seat is the one the delve builds: the class-feature data of
 * `featureOverrides.ts` keyed off the printed feature name ("Combat
 * Challenge"), and a real compendium card (Cleave, Fighter Attack 1)
 * compiled by `compilePcPower` — the same pair `pass67-character-panel-
 * fixtures.json`'s `dwarf-fighter-1` seats.
 *
 * Run: node --import tsx --test packages/shared/tests/combat/gap-conditions-marks.test.ts
 */

import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { cell, encounter, ev, evs, mba, monster, pc, runner, type Runner } from './harness.js';
import { classFeaturesFor } from '../../src/combat/featureOverrides.js';
import { alwaysHits, compileSourcePower, printed } from './gap-conditions-source.js';

/** `dwarf-fighter-1`'s printed ability spread (pass67-character-panel-fixtures.json). */
const DWARF_FIGHTER = { str: 18, con: 14, dex: 12, int: 10, wis: 13, cha: 8 };

const CLEAVE = compileSourcePower('ID_FMP_POWER_992', { attackBonus: 60, weaponDieExpr: '1d8', abilities: DWARF_FIGHTER });

/**
 * Borin (fighter, Combat Challenge + the source Cleave card), an ally, and one
 * orc between them. `borinAt` moves the fighter so the adjacency clause can be
 * tested from both sides.
 */
function table(borinAt: { x: number; y: number; elev: number }): Runner {
  const feature = classFeaturesFor('fighter', 1, ['Combat Challenge'], { abilities: DWARF_FIGHTER });
  const r = runner(encounter({ combatants: [
    pc('borin', {
      pos: borinAt, initiativeBonus: 20, abilities: DWARF_FIGHTER,
      powers: [alwaysHits(CLEAVE.def), mba(60, '1d8+4')],
      triggers: feature.triggers, passives: { features: ['combatChallenge'] },
    } as never),
    pc('ally', { pos: { x: 6, y: 2, elev: 0 }, initiativeBonus: 10, maxHp: 90 }),
    monster('orc', { pos: { x: 5, y: 2, elev: 0 }, initiativeBonus: 0, maxHp: 200 }),
  ] }));
  r.start();
  return r;
}

describe('probe 3 — marked (RC p.230: "a −2 penalty to attack rolls for any attack that does not include the marking creature as a target; a creature can be subject to only one mark at a time; a new mark supersedes the old")', () => {
  it('[source] Cleave\'s hit carries the Fighter\'s mark and the −2 follows it', () => {
    // GIVEN — Fighter Attack 1 (at-will), the card text the fixture seats.
    assert.match(printed('ID_FMP_POWER_992', 'Hit'), /1\[W\] \+ Strength modifier damage/i);
    assert.deepEqual(CLEAVE.notAutomated, [], 'the card compiles with no refused clause');
    const r = table({ x: 4, y: 2, elev: 0 });
    // WHEN
    r.d20(15); r.die(8, 5);
    const attack = r.do({ type: 'Attack', actorId: 'borin', powerId: CLEAVE.def.id, targetIds: ['orc'] });
    // THEN — the mark lands on the attack's target.
    assert.equal(ev(attack, 'MarkApplied').byId, 'borin');
    assert.equal(r.at('orc').marks.markedBy, 'borin');
    assert.equal(r.at('orc').marks.feature, 'combatChallenge');
    r.endTurn(); r.endTurn();
    // AND — the orc's swing at the ally carries the −2; a swing back at the
    // fighter does not.
    r.d20(15, 15); r.die(8, 4, 4, 4);
    const atAlly = r.do({ type: 'Attack', actorId: 'orc', powerId: r.at('orc').powers[0].def.id, targetIds: ['ally'] });
    const orcSwing = evs(atAlly, 'AttackResolved').find(a => a.attackerId === 'orc');
    assert.ok(orcSwing);
    assert.equal(orcSwing.terms.some(t => t.label === 'marked by Borin'.replace('Borin', 'borin') && t.value === -2), true, JSON.stringify(orcSwing.terms));
  });

  it('[source] the Combat Challenge interrupt fires once, only while the fighter is adjacent', () => {
    // GIVEN — PHB Fighter, Combat Challenge: "you can make a melee basic attack
    // against that enemy" as an immediate interrupt "when an enemy marked by you
    // is adjacent to you and shifts or makes an attack that does not include you
    // as a target".
    // Only the distance varies: the mark itself is Combat Challenge's own, and
    // is placed the same way in both runs.
    const run = (borinAt: { x: number; y: number; elev: number }): ReturnType<typeof evs<'TriggerFired'>> => {
      const r = table(borinAt);
      r.do({ type: 'ApplyEffect', actorId: 'borin', targetId: 'orc', effect: { kind: 'mark', duration: 'eont', feature: 'combatChallenge', who: 'target' }, sourceId: 'borin' });
      assert.equal(r.at('orc').marks.feature, 'combatChallenge');
      r.endTurn(); r.endTurn();
      assert.equal(r.turn(), 'orc');
      r.d20(15, 15); r.die(8, 4, 4, 4);
      return evs(r.do({ type: 'Attack', actorId: 'orc', powerId: r.at('orc').powers[0].def.id, targetIds: ['ally'] }), 'TriggerFired');
    };
    // THEN
    const near = run({ x: 4, y: 2, elev: 0 });   // one square from the orc
    assert.equal(near.some(t => t.when === 'markedEnemyAttacksOther'), true, 'the adjacent fighter punishes');
    const far = run({ x: 2, y: 2, elev: 0 });    // three squares from the orc
    assert.equal(far.some(t => t.when === 'markedEnemyAttacksOther'), false, 'a fighter three squares away does not');
  });

  it('[source] the interrupt resolves before the triggering attack (RC p.236: "an interrupt acts before the action that triggered it")', () => {
    const r = table({ x: 4, y: 2, elev: 0 });
    r.d20(15); r.die(8, 5);
    r.do({ type: 'Attack', actorId: 'borin', powerId: CLEAVE.def.id, targetIds: ['orc'] });
    r.endTurn(); r.endTurn();
    r.d20(15, 15); r.die(8, 4, 4, 4);
    const events = r.do({ type: 'Attack', actorId: 'orc', powerId: r.at('orc').powers[0].def.id, targetIds: ['ally'] });
    const order = events.map(e => e.body.type);
    const declared = order.indexOf('AttackDeclared');
    const fired = order.indexOf('TriggerFired');
    const firstResolved = order.indexOf('AttackResolved');
    assert.ok(declared >= 0 && fired > declared, 'the trigger fires after the orc declares');
    assert.ok(fired < firstResolved, 'and before any attack roll is resolved');
    const resolved = evs(events, 'AttackResolved');
    assert.equal(resolved[0].attackerId, 'borin', 'the fighter swings first');
  });

  it('[source] Combat Challenge and its shift punishment share the one immediate per round (RC p.236)', () => {
    const r = table({ x: 4, y: 2, elev: 0 });
    r.d20(15); r.die(8, 5);
    r.do({ type: 'Attack', actorId: 'borin', powerId: CLEAVE.def.id, targetIds: ['orc'] });
    r.endTurn(); r.endTurn();
    r.d20(15, 15); r.die(8, 4, 4, 4);
    r.do({ type: 'Attack', actorId: 'orc', powerId: r.at('orc').powers[0].def.id, targetIds: ['ally'] });
    assert.equal(r.at('borin').actions.immediateUsedRound, r.state.round);
    // WHEN — the marked orc now shifts, the second Combat Challenge trigger.
    const shift = r.tryDo({ type: 'Move', actorId: 'orc', path: [cell(5, 3)], mode: 'shift' });
    // THEN — no second punishment this round.
    assert.equal(shift.legality.legal, true);
    assert.equal(evs(shift.events, 'TriggerFired').filter(t => t.when === 'markedEnemyShifts').length, 0);
  });

  it('[direct] a newer mark supersedes the older one, and only one mark is kept (RC p.230)', () => {
    const r = table({ x: 4, y: 2, elev: 0 });
    r.do({ type: 'ApplyEffect', actorId: 'borin', targetId: 'orc', effect: { kind: 'mark', duration: 'encounter', who: 'target' }, sourceId: 'borin' });
    const second = r.do({ type: 'ApplyEffect', actorId: 'ally', targetId: 'orc', effect: { kind: 'mark', duration: 'encounter', who: 'target' }, sourceId: 'ally' });
    assert.equal(ev(second, 'MarkApplied').superseded, 'borin');
    assert.equal(r.at('orc').marks.markedBy, 'ally');
    assert.equal(r.at('orc').conditions.filter(c => c.kind === 'marked').length, 1);
  });

  it('[direct] ADJUDICATION — the engine ends a mark when its marker drops', () => {
    // RC p.230's Marked entry lists only the duration running out and a newer
    // mark superseding it as the general ways a mark ends; it does not print a
    // "marker down" clause. The engine ends it (`reason: 'sourceDown'`), which
    // ENGINE-SEMANTICS.md records. Kept as a guard on the engine's choice, not
    // reported as a gap.
    const r = runner(encounter({ combatants: [
      pc('borin', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 20, maxHp: 20 }),
      monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 0, maxHp: 200 }),
    ] }));
    r.start();
    r.do({ type: 'ApplyEffect', actorId: 'borin', targetId: 'orc', effect: { kind: 'mark', duration: 'encounter', who: 'target' }, sourceId: 'borin' });
    assert.equal(r.at('orc').marks.markedBy, 'borin');
    const events = r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'borin', effect: { kind: 'damage', damage: { flat: 40, type: [] } } });
    assert.equal(ev(events, 'ConditionEnded').reason, 'sourceDown');
    assert.equal(r.at('orc').marks.markedBy, null);
  });

  it('[direct] the mark\'s −2 rides an attack that does not name the marker, and lifts when it does', () => {
    const r = table({ x: 4, y: 2, elev: 0 });
    r.do({ type: 'ApplyEffect', actorId: 'borin', targetId: 'orc', effect: { kind: 'mark', duration: 'encounter', who: 'target' }, sourceId: 'borin' });
    r.endTurn(); r.endTurn();
    r.d20(15, 15);
    const atAlly = r.do({ type: 'Attack', actorId: 'orc', powerId: r.at('orc').powers[0].def.id, targetIds: ['ally'] });
    assert.equal(evs(atAlly, 'AttackResolved')[0].terms.some(t => t.value === -2 && /marked by/.test(t.label)), true);
    r.endTurn(); r.untilTurn('orc');
    r.d20(15);
    const atBorin = r.do({ type: 'Attack', actorId: 'orc', powerId: r.at('orc').powers[0].def.id, targetIds: ['borin'] });
    assert.equal(evs(atBorin, 'AttackResolved')[0].terms.some(t => /marked by/.test(t.label)), false);
  });
});
