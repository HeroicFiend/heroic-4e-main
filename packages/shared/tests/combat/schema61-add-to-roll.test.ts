/**
 * Schema 61 — a bonus to the owner's own missed roll (Heroic Effort, Human racial: "Trigger: you miss with an
 * attack or fail a saving throw. Effect: you gain a +4 racial bonus to the attack roll or the saving throw").
 *
 * (tracker DamlZHYC97C52B2DIdiT): using it from the bar after a miss did nothing (the delve had no
 * way to amend a scored roll) and spent the encounter use. The miss half now rides the stage-one `attackRoll`
 * window beside the rerolls: the accepted bonus is added to the SAME die and the roll re-judged.
 *
 * Run: node --import tsx --test packages/shared/tests/combat/schema61-add-to-roll.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { compilePcPower } from '../../src/combat/compilePcPower.js';
import { encounter, ev, evs, mba, monster, pc, power, runner, type Runner } from './harness.js';

const heroicEffort = () => power({
  id: 'pw-heroic-effort', name: 'Heroic Effort', kind: 'utility', action: 'none', usage: { kind: 'encounter' },
  area: { kind: 'personal' }, targets: { count: 'one', filter: 'self' },
  trigger: { when: 'missed', who: 'self', actionCost: 'none', label: 'Heroic Effort', then: { effects: [], addToRoll: 4 } },
});

/** Hero +10 vs the orc's AC 18: a natural 6 (16) misses by two; +4 makes it 20, a hit. */
function table(): Runner {
  const r = runner(encounter({ combatants: [
    pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 20, powers: [mba(10, '1d8+4', { id: 'pw-mba' }), heroicEffort()] }),
    monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 0, maxHp: 200, defenses: { ac: 18, fort: 16, ref: 13, will: 12 } }),
  ] }));
  r.start();
  return r;
}

describe('Schema 61 — addToRoll: the same die, re-judged with the bonus', () => {
  it('the compiler reads Heroic Effort as a missed-roll interrupt worth +4', () => {
    const { def, notAutomated } = compilePcPower({
      id: 'ID_FMP_POWER_13213', name: 'Heroic Effort', usage: 'Encounter', actionType: 'No Action', attackType: 'Personal', rangeLine: 'Personal',
      keywords: [], className: 'Human Racial', level: null, target: null, attackLine: null, hitLine: null, missLine: null,
      effectLine: 'You gain a +4 racial bonus to the attack roll or the saving throw.', triggerLine: 'You miss with an attack or fail a saving throw.',
    } as any, { level: 1, abilities: { str: 18, con: 14, dex: 12, int: 10, wis: 10, cha: 12 } } as any);
    assert.equal(def.trigger?.when, 'missed');
    assert.equal(def.trigger?.who, 'self');
    assert.equal(def.trigger?.then.addToRoll, 4);
    // 0.8.330: the save half rides the failed-save window (fix-0.8.330-sheet-lines.test.ts), and a seat is offered it.
    assert.equal(def.trigger?.alsoWhen, 'saveFailed');
    assert.equal(def.trigger?.offer, true);
    assert.ok(!notAutomated.some(n => /saving throw/.test(n)), 'the save half is no longer a note');
  });

  it('a miss by two becomes a hit with the +4, on the same die, and the use is spent', () => {
    const r = table();
    r.d20(6);
    const events = r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-mba', targetIds: ['orc'] });
    const resolved = ev(events, 'AttackResolved');
    assert.equal(resolved.natural, 6, 'the die is not rerolled');
    assert.equal(resolved.total, 20, '6 + 10 + 4');
    assert.equal(resolved.outcome, 'hit');
    assert.ok(evs(events, 'TriggerFired').some(t => t.label === 'Heroic Effort' && t.when === 'missed'));
    assert.ok(evs(events, 'RollMade').some(m => /Heroic Effort/.test(m.label)), 'the bonus is named on the roll');
    assert.ok(evs(events, 'PowerExpended').some(p => p.powerName === 'Heroic Effort'));
    assert.ok(evs(events, 'DamageApplied').length === 1, 'the hit lands its damage');
  });

  it('a miss by more than four stays a miss and keeps the card; a later miss by two takes it, and a third gets nothing', () => {
    const r = table();
    r.d20(2);
    const first = r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-mba', targetIds: ['orc'] });
    assert.equal(ev(first, 'AttackResolved').outcome, 'miss');
    // 0.8.330 (review fixes 2): 2 + 10 + 4 = 16 < 18 — a +4 that cannot make the hit changes nothing, so it is not taken
    // (it used to be spent on any miss).
    assert.ok(!evs(first, 'TriggerFired').some(t => t.label === 'Heroic Effort'));
    r.endTurn();
    r.untilTurn('hero');
    r.d20(6).die(8, 4);
    const second = r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-mba', targetIds: ['orc'] });
    assert.equal(ev(second, 'AttackResolved').total, 20, '6 + 10 + 4');
    r.endTurn();
    r.untilTurn('hero');
    r.d20(6);
    const third = r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-mba', targetIds: ['orc'] });
    const resolved = ev(third, 'AttackResolved');
    assert.equal(resolved.total, 16, 'no bonus left to add');
    assert.equal(resolved.outcome, 'miss');
  });
});
