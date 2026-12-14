/**
 * Rules battery — Battlerager Vigor (Martial Power): Con modifier in temp
 * hp on every melee/close weapon hit, ADDED to the power's own temp hp
 * (2026-09-02: Crushing Surge gave +4 where +8 was owed).
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { classFeaturesFor } from '../../src/combat/featureOverrides.js';
import { encounter, evs, monster, pc, power, runner } from './harness.js';

const ABIL = { str: 18, con: 18, dex: 10, int: 10, wis: 10, cha: 10 } as const;

describe('Battlerager Vigor (0.8.249)', () => {
  it('registers as an auto on-hit trigger that stacks Con modifier temp hp', () => {
    const d = classFeaturesFor('fighter', 1, ['Battlerager Vigor'], { abilities: ABIL as never });
    const t = d.triggers?.find(x => x.label === 'Battlerager Vigor');
    assert.ok(t, 'trigger present');
    assert.equal(t?.when, 'hit');
    assert.deepEqual(t?.then.effects, [{ kind: 'heal', tempHp: 4, who: 'self', stackTempHp: true }]);
    // SC1: the +1/+2 damage bonus is a modifier under the temp-hp predicate; SC2: the miss-every-target grant is the missedAll trigger.
    assert.equal((d.notAutomated ?? []).length, 0, 'the miss clause is automated (SC2)');
    assert.ok(d.triggers?.some(x => x.when === 'missedAll'), 'the missedAll trigger');
    assert.equal(d.modifiers?.length, 2, 'the damage bonus and its weapon-group step are modifiers');
  });

  it('an Invigorating hit gives the power’s temp hp PLUS Vigor’s: 4 + 4 = 8', () => {
    // GIVEN — a fighter with Vigor and a Crushing Surge-shaped power (hit: damage + 4 temp hp)
    const d = classFeaturesFor('fighter', 1, ['Battlerager Vigor'], { abilities: ABIL as never });
    const surge = power({
      id: 'pw-surge', name: 'Crushing Surge', action: 'standard', keywords: ['invigorating', 'martial', 'weapon'],
      area: { kind: 'melee', reach: 1, weapon: true }, targets: { count: 'one', filter: 'enemy' },
      attack: { vs: 'ac', bonus: 20, kind: 'melee', weapon: true },
      hit: [{ kind: 'damage', damage: { flat: 5, type: [] } }, { kind: 'heal', tempHp: 4, who: 'self' }],
    });
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 10, powers: [surge], triggers: d.triggers }),
      monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 0 }),
    ] }));
    r.start();
    r.d20(15);
    // WHEN
    const events = r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-surge', targetIds: ['orc'] });
    // THEN
    assert.equal(evs(events, 'AttackResolved')[0]?.outcome, 'hit');
    assert.equal(evs(events, 'TempHpGranted').length, 2, 'the power grants, then Vigor adds');
    assert.equal(r.at('hero').tempHp, 8);
  });

  it('a plain melee weapon hit still gives Vigor’s Con modifier', () => {
    const d = classFeaturesFor('fighter', 1, ['Battlerager Vigor'], { abilities: ABIL as never });
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 10, triggers: d.triggers }),
      monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 0 }),
    ] }));
    r.start();
    r.d20(15);
    r.do({ type: 'Attack', actorId: 'hero', powerId: r.at('hero').powers[0].def.id, targetIds: ['orc'] });
    assert.equal(r.at('hero').tempHp, 4);
  });
});
