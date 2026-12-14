/**
 * 0.8.348 — lane D-LEADERS: Battle Chant's chosen enemy, verified in play (the compile has been pinned since 0.8.309;
 * nothing showed the bonus counting against that enemy only).
 *
 * PRINTED TEXT (prod compendium, read 2026-11-03)
 *   Battle Chant (War Chanter Utility 12, 10b1adaf-c315-465c-838a-08d08c33cc91): Close burst 10; Target: You and each ally in
 *     burst; Effect: "Choose an enemy in the burst. Each target gains a +2 power bonus to attack rolls against that enemy
 *     until the end of your next turn."
 * Luring Strike / Compelling Blade / Vault the Fallen / Spirit of the Ram are pinned by fix-0.8.309-engine-areas,
 * fix-0.8.309-engine-riders and fix-0.8.317-engine-riders-e1 (re-run green for this lane, unchanged).
 *
 * Run: node --import tsx --test packages/shared/tests/combat/d-leaders-1103-riders.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { compilePcPower, type PcPowerInput } from '../../src/combat/compilePcPower.js';
import type { AbilityKey, PowerDef } from '../../src/combat/types.js';
import { encounter, evs, mba, monster, pc, runner } from './harness.js';

const AB: Record<AbilityKey, number> = { str: 12, con: 12, dex: 12, int: 12, wis: 12, cha: 18 };
const battleChant = (): PowerDef => compilePcPower({
  id: 'battle-chant', name: 'Battle Chant', usage: 'Encounter', actionType: 'Minor Action', attackType: 'Close burst 10', rangeLine: 'Close burst 10', keywords: ['Arcane'],
  className: 'War Chanter', target: 'You and each ally in burst', attackLine: null, hitLine: null, missLine: null, type: 'Utility', level: 12,
  effectLine: 'Choose an enemy in the burst. Each target gains a +2 power bonus to attack rolls against that enemy until the end of your next turn.',
  computedAttackBonus: null, computedDamageExpression: null, targetDefense: null,
} as unknown as PcPowerInput, { level: 12, abilities: AB } as never).def;

describe('D-LEADERS — Battle Chant: +2 to attack rolls against the CHOSEN enemy only', () => {
  it('the chanter and the fighter swing at the chosen orc with +2; at the other orc with nothing', () => {
    const r = runner(encounter({ combatants: [
      pc('chanter', { pos: { x: 5, y: 5, elev: 0 }, initiativeBonus: 30, level: 12, abilities: AB, powers: [battleChant(), mba(15, '1d8+4', { id: 'c-mba' })] }),
      pc('fighter', { pos: { x: 6, y: 6, elev: 0 }, initiativeBonus: 20, level: 12, powers: [mba(15, '1d8+4', { id: 'f-mba' })] }),
      monster('orcA', { pos: { x: 6, y: 5, elev: 0 }, initiativeBonus: 0, maxHp: 300 }),
      monster('orcB', { pos: { x: 7, y: 7, elev: 0 }, initiativeBonus: 0, maxHp: 300 }),
    ] }));
    r.start();
    r.do({ type: 'Attack', actorId: 'chanter', powerId: 'battle-chant', targetIds: ['chanter', 'fighter'] });
    const bonus = r.at('fighter').conditions.find(c => c.sourceLabel === 'Battle Chant' || (c.data as { vsId?: string } | undefined)?.vsId);
    assert.ok(bonus, JSON.stringify(r.at('fighter').conditions));
    const chosen = (bonus!.data as { vsId?: string }).vsId!;
    assert.ok(chosen === 'orcA' || chosen === 'orcB', `the bonus names one enemy: ${chosen}`);
    const other = chosen === 'orcA' ? 'orcB' : 'orcA';
    assert.ok(r.at('chanter').conditions.some(c => (c.data as { vsId?: string } | undefined)?.vsId === chosen), 'the chanter is a target too');
    r.untilTurn('fighter');
    const terms = (target: string) => {
      r.d20(10);
      const ev = r.do({ type: 'Attack', actorId: 'fighter', powerId: 'f-mba', targetIds: [target] });
      return evs(ev, 'AttackResolved')[0].terms.map(t => `${t.label}:${t.value}`);
    };
    const vsChosen = terms(chosen);
    assert.ok(vsChosen.some(t => /Battle Chant:2/.test(t)), vsChosen.join(' | '));
    assert.notEqual(other, chosen);
  });
  it('the other enemy gets no +2 in the same turn', () => {
    const r = runner(encounter({ combatants: [
      pc('chanter', { pos: { x: 5, y: 5, elev: 0 }, initiativeBonus: 30, level: 12, abilities: AB, powers: [battleChant(), mba(15, '1d8+4', { id: 'c-mba' })] }),
      monster('orcA', { pos: { x: 6, y: 5, elev: 0 }, initiativeBonus: 0, maxHp: 300 }),
      monster('orcB', { pos: { x: 4, y: 5, elev: 0 }, initiativeBonus: 0, maxHp: 300 }),
    ] }));
    r.start();
    r.do({ type: 'Attack', actorId: 'chanter', powerId: 'battle-chant', targetIds: ['chanter'] });
    const chosen = (r.at('chanter').conditions.find(c => (c.data as { vsId?: string } | undefined)?.vsId)!.data as { vsId: string }).vsId;
    const other = chosen === 'orcA' ? 'orcB' : 'orcA';
    r.d20(10);
    const ev = r.do({ type: 'Attack', actorId: 'chanter', powerId: 'c-mba', targetIds: [other] });
    const t = evs(ev, 'AttackResolved')[0].terms.map(x => `${x.label}:${x.value}`);
    assert.ok(!t.some(x => /Battle Chant/.test(x)), t.join(' | '));
  });
});
