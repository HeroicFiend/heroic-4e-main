/**
 * GAP HUNT (pass69) — probe group 8: regeneration.
 *
 * Printed rule, quoted from the retained compendium entry "Regeneration"
 * (sheepy_glossary_glossary161, PHB p.293 / MM p.282 / PHB3 p.222 / RC p.260),
 * fetched 2026-09-11:
 *
 *   "Regeneration is a special form of healing that restores a fixed number of
 *    hit points every round. Regeneration doesn't rely on healing surges."
 *   "Heal Each Turn: If a creature has regeneration and at least 1 hit point,
 *    it regains a specified number of hit points at the start of its turn.
 *    However, if its current hit point total is 0 or lower, it does not regain
 *    hit points through regeneration."
 *   "Not Cumulative: If a creature gains regeneration more than once, only the
 *    largest amount of regeneration applies."
 *
 * SOURCE-BACKED card: Regeneration Infusion, ID_FMP_POWER_4142, Artificer
 * Utility 6 — "Effect: The target gains regeneration equal to your
 * Constitution modifier until the end of the encounter. As a minor action, the
 * target can end the effect to spend a healing surge."; "Target: You or one
 * ally in burst; target must be bloodied"; Close burst 10, Daily, Minor Action.
 * Level 6 puts it squarely inside the band a PG delve runs.
 *
 * Run: node --import tsx --test packages/shared/tests/combat/gap-healing-regeneration.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { encounter, ev, evs, monster, noEv, pc, runner, type PowerDef, type Runner } from './harness.js';
import { compilePcPower } from '../../src/combat/compilePcPower.js';
import { cardFromSource, ruleText, source } from './gap-healing-sources.js';

const ARTIFICER = { str: 10, con: 16, dex: 12, int: 18, wis: 13, cha: 11 }; // Con +3

function regenerationInfusion(level = 6): PowerDef {
  return compilePcPower(cardFromSource('ID_FMP_POWER_4142', { className: 'Artificer', level }), { abilities: ARTIFICER, level } as never).def;
}

const hurt = (r: Runner, id: string, amount: number) =>
  r.do({ type: 'ApplyEffect', actorId: 'host', targetId: id, effect: { kind: 'damage', damage: { flat: amount, type: [] } } });

function board(allyOver: Parameters<typeof pc>[1] = {}): Runner {
  const r = runner(encounter({ combatants: [
    pc('artificer', { pos: { x: 2, y: 2, elev: 0 }, className: 'artificer', level: 6, abilities: ARTIFICER, initiativeBonus: 20, powers: [regenerationInfusion()] }),
    pc('ally', { pos: { x: 4, y: 2, elev: 0 }, initiativeBonus: 10, maxHp: 40, surges: 9, surgeValue: 10, ...allyOver }),
    monster('orc', { pos: { x: 10, y: 10, elev: 0 }, initiativeBonus: 0, maxHp: 400 }),
  ] }));
  r.start();
  return r;
}

describe('pass69 probe 8 — regeneration (PHB p.293 / RC p.260)', () => {
  it('the retained printed rule and card are the ones under test', () => {
    assert.match(ruleText('sheepy_glossary_glossary161'), /if its current hit point total is 0 or lower, it does not regain hit points through regeneration/i);
    assert.match(ruleText('sheepy_glossary_glossary161'), /only the largest amount of regeneration applies/i);
    const f = source('ID_FMP_POWER_4142').fields;
    assert.match(f['Effect'], /gains regeneration equal to your Constitution modifier until the end of the encounter/i);
    assert.match(f['Target'], /target must be bloodied/i);
  });

  it('the card compiles to a regeneration rider that reads the ARTIFICER’s Constitution', () => {
    // SOURCE-BACKED. "equal to YOUR Constitution modifier" — the infuser's.
    const p = regenerationInfusion();
    assert.deepEqual(p.area, { kind: 'closeBurst', size: 10 });
    assert.equal(p.action, 'minor');
    assert.deepEqual(p.usage, { kind: 'daily' });
    const e = p.effect[0] as Extract<PowerDef['effect'][number], { kind: 'regeneration' }>;
    assert.equal(e.kind, 'regeneration');
    assert.equal(e.ability, 'con');
    assert.equal(p.targets.predicate?.kind, 'target.isBloodied', 'the printed "target must be bloodied" is enforced');
  });

  it('the printed "target must be bloodied" refuses an unhurt ally', () => {
    // SOURCE-BACKED.
    const r = board();
    const legality = r.check({ type: 'UsePower', actorId: 'artificer', powerId: regenerationInfusion().id, targetIds: ['ally'] });
    assert.equal(legality.legal, false, 'an ally at full hit points is not a legal target');
  });

  it('a bloodied ally regains the infuser’s Constitution modifier at the start of each of its own turns', () => {
    // SOURCE-BACKED card, printed rule "Heal Each Turn".
    const r = board();
    hurt(r, 'ally', 25); // 40 -> 15, bloodied (bloodied value 20)
    r.do({ type: 'UsePower', actorId: 'artificer', powerId: regenerationInfusion().id, targetIds: ['ally'] });
    assert.equal(r.at('ally').conditions.some(c => c.kind === 'regeneration'), true);
    r.endTurn(); // artificer -> ally's turn starts
    assert.equal(r.turn(), 'ally');
    assert.equal(r.at('ally').hp, 18, '15 + Constitution modifier 3');
    r.endTurn(); r.endTurn(); // orc, then round 2 back to the artificer
    r.endTurn();
    assert.equal(r.at('ally').hp, 21, 'and again next round');
  });

  it('regeneration spends no healing surge', () => {
    // SOURCE-BACKED. RC: "Regeneration doesn't rely on healing surges."
    const r = board();
    hurt(r, 'ally', 25);
    r.do({ type: 'UsePower', actorId: 'artificer', powerId: regenerationInfusion().id, targetIds: ['ally'] });
    const before = r.at('ally').surges;
    const events = r.endTurn();
    assert.equal(ev(events, 'Regenerated').amount, 3);
    assert.equal(r.at('ally').surges, before);
    assert.equal(r.state.history.thisEncounter.surgesSpent, 0);
  });

  it('a creature at 0 hit points or lower regains nothing from regeneration', () => {
    // SOURCE-BACKED card, printed rule. The creature keeps the condition; it
    // simply does not tick while it is down.
    const r = board();
    hurt(r, 'ally', 25);
    r.do({ type: 'UsePower', actorId: 'artificer', powerId: regenerationInfusion().id, targetIds: ['ally'] });
    hurt(r, 'ally', 20); // 15 -> -5, dying
    assert.equal(r.at('ally').status.dying, true);
    r.endTurn();
    assert.equal(r.turn(), 'ally');
    assert.equal(r.at('ally').hp, -5, 'regeneration does not lift a dying creature off the floor');
    assert.equal(r.at('ally').conditions.some(c => c.kind === 'regeneration'), true, 'the effect is still on it');
  });

  it('two sources of regeneration do not add: only the largest applies', () => {
    // DIRECT SETUP for the stacking rule (a passive 5 plus the card's 3).
    const r = runner(encounter({ combatants: [
      pc('artificer', { pos: { x: 2, y: 2, elev: 0 }, className: 'artificer', level: 6, abilities: ARTIFICER, initiativeBonus: 20, powers: [regenerationInfusion()] }),
      pc('ally', { pos: { x: 4, y: 2, elev: 0 }, initiativeBonus: 10, maxHp: 40, regeneration: { amount: 5 } }),
      monster('orc', { pos: { x: 10, y: 10, elev: 0 }, initiativeBonus: 0, maxHp: 400 }),
    ] }));
    r.start();
    hurt(r, 'ally', 25); // -> 15, bloodied
    r.do({ type: 'UsePower', actorId: 'artificer', powerId: regenerationInfusion().id, targetIds: ['ally'] });
    const events = r.endTurn();
    assert.equal(ev(events, 'Regenerated').amount, 5, 'the larger of 5 and 3, never 8');
    assert.equal(r.at('ally').hp, 20);
  });

  it('regeneration printed "while bloodied" stops the moment the creature is no longer bloodied', () => {
    // DIRECT SETUP (a monster passive, the usual carrier of the clause).
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 20, maxHp: 60 }),
      monster('troll', { pos: { x: 6, y: 2, elev: 0 }, initiativeBonus: 10, maxHp: 60, passives: { regeneration: { amount: 10, whileBloodiedOnly: true } } }),
    ] }));
    r.start();
    r.endTurn(); // hero -> troll's turn
    noEv(r.endTurn(), 'Regenerated'); // ends troll's turn; it never ticked at full hp
    assert.equal(r.at('troll').hp, 60);
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'troll', effect: { kind: 'damage', damage: { flat: 35, type: [] } } }); // -> 25, bloodied
    const events = r.endTurn(); // hero's turn ends -> troll's turn starts
    assert.equal(ev(events, 'Regenerated').amount, 10);
  });

  it('the card’s second sentence — trading the effect for a surge as a minor action — is carried on the rider’s own clock', () => {
    // SOURCE-BACKED. "As a minor action, the target can end the effect to spend
    // a healing surge." The compiler puts that on the rider's duration as an
    // event clock (untilEvent / action 'minor' / also 'encounter') rather than
    // as a separate grantable action; no `EndEffect`-for-a-surge verb exists,
    // so the trade is not something the seat can actually take. Recorded as the
    // engine's current reading, not re-argued here.
    const e = regenerationInfusion().effect[0] as Extract<PowerDef['effect'][number], { kind: 'regeneration' }>;
    assert.equal(e.duration && typeof e.duration === 'object' ? (e.duration as { kind: string }).kind : null, 'untilEvent');
    assert.deepEqual(
      e.duration && typeof e.duration === 'object' ? { ...(e.duration as Record<string, unknown>) } : null,
      { kind: 'untilEvent', event: 'ends', who: 'subject', action: 'minor', also: 'encounter' },
    );
  });

  it('a monster that regenerates only above 0 hit points still dies when it is dropped', () => {
    // DIRECT SETUP — a delve player must not watch a "dead" troll stand back up.
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 20, maxHp: 60 }),
      monster('troll', { pos: { x: 6, y: 2, elev: 0 }, initiativeBonus: 10, maxHp: 30, passives: { regeneration: { amount: 10 } } }),
      monster('orc', { pos: { x: 8, y: 8, elev: 0 }, initiativeBonus: 1, maxHp: 400 }),
    ] }));
    r.start();
    const events = r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'troll', effect: { kind: 'damage', damage: { flat: 30, type: [] } } });
    assert.equal(ev(events, 'Died').reason, 'damage');
    r.endTurn(); r.endTurn(); r.endTurn();
    assert.equal(evs(r.log, 'Regenerated').length, 0, 'a dead regenerator never ticks');
    assert.equal(r.at('troll').hp <= 0, true);
  });
});
