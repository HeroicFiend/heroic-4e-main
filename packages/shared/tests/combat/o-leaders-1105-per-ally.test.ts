/**
 * 0.8.351 — O-LEADERS item 1: "N damage for each OF YOUR allies adjacent to it" was read as a flat N (found by
 * D-RUNS C4 on a reporter's avenger's Fury's Advance). The S3 count reader (`damage.per`) only knew "for each ally …"; the "of your"
 * spelling fell through, the count was noted and the damage was dealt once even with no ally there.
 *
 * PRINTED TEXT (prod compendium, read 2026-11-05)
 *   Fury's Advance (Avenger Attack 3, 3fffa07c-9e58-4624-a471-e28060d14969): Hit: "1[W] damage. You push the target 1 square,
 *     and it takes 3 damage for each of your allies adjacent to it after the push. You then shift 1 square to a square
 *     adjacent to the target."
 *   Warlord's Fury (Warlord Attack 25, 142787be-e1e9-4733-81c3-51ac68ae646d): Hit: "3[W] + Strength modifier damage and you
 *     slide the target 5 squares. The target takes 1[W] extra damage for each of your allies adjacent to it at the end of
 *     the slide."
 *   Crushing Despair (Cleric Attack 9, 21be3048-a478-42ce-adb3-c13d64ee934e): Effect: "At the end of each of the target's
 *     turns, it takes 5 psychic damage for each of your allies adjacent to it. …"
 *   Bold Company (class feature, c537350a-efce-4ea7-ab04-928cae4c6ea4): "Whenever you hit an enemy and deal damage, you deal
 *     2 extra damage to that enemy for each of your allies adjacent to it."
 *
 * Run: node --import tsx --test packages/shared/tests/combat/o-leaders-1105-per-ally.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { compilePcPower, type PcPowerInput } from '../../src/combat/compilePcPower.js';
import { parseEffectText } from '../../src/combat/effectText.js';
import { compileFeature } from '../../src/combat/compileFeature.js';
import type { AbilityKey, Effect, PowerDef } from '../../src/combat/types.js';
import { encounter, evs, mba, monster, pc, runner } from './harness.js';

const AB: Record<AbilityKey, number> = { str: 12, con: 12, dex: 14, int: 14, wis: 18, cha: 10 };
const FURY_HIT = '1[W] damage. You push the target 1 square, and it takes 3 damage for each of your allies adjacent to it after the push. You then shift 1 square to a square adjacent to the target.';
const furysAdvance = (): PowerDef => compilePcPower({
  id: 'furys-advance', name: "Fury's Advance", usage: 'Encounter', actionType: 'Minor Action', attackType: 'Melee weapon', rangeLine: 'Melee weapon',
  keywords: ['Divine', 'Weapon'], className: 'Avenger', target: 'One creature', attackLine: 'Wisdom vs. AC', hitLine: FURY_HIT, missLine: null,
  effectLine: null, computedAttackBonus: 9, computedDamageExpression: null, targetDefense: 'AC', type: 'Attack', level: 3,
} as unknown as PcPowerInput, { level: 3, abilities: AB } as never).def;

const perOf = (effects: Effect[]) => effects.filter((e): e is Effect & { kind: 'damage' } => e.kind === 'damage' && !!e.damage.per).map(e => e.damage.per);

describe("O-LEADERS — Fury's Advance: 3 damage for each of your allies adjacent to the target after the push", () => {
  it('compiles the count (allies adjacent to the target), with nothing noted', () => {
    const def = furysAdvance();
    assert.deepEqual(perOf(def.hit), [{ of: 'allyAdjacentToTarget' }]);
    assert.deepEqual(def.notAutomated ?? [], []);
    const kinds = def.hit.map(e => e.kind);
    assert.ok(kinds.indexOf('forcedMove') < kinds.lastIndexOf('damage'), `the count is taken after the push: ${kinds.join(',')}`);
  });

  const play = (allies: Array<{ x: number; y: number }>) => {
    const r = runner(encounter({ combatants: [
      pc('avenger', { pos: { x: 5, y: 5, elev: 0 }, initiativeBonus: 30, level: 3, abilities: AB, powers: [furysAdvance()] }),
      ...allies.map((p, i) => pc(`ally${i}`, { pos: { ...p, elev: 0 }, initiativeBonus: 10 - i })),
      monster('orc', { pos: { x: 6, y: 5, elev: 0 }, initiativeBonus: 0, maxHp: 200 }),
    ] }));
    r.start();
    r.d20(15);
    const ev = r.do({ type: 'Attack', actorId: 'avenger', powerId: 'furys-advance', targetIds: ['orc'] });
    const pushed = evs(ev, 'ForcedMoved').find(f => f.targetId === 'orc');
    const dmg = evs(ev, 'DamageApplied').filter(d => d.targetId === 'orc').map(d => d.amount);
    return { pushed, dmg, r };
  };

  it('no ally adjacent after the push: the 3 damage is not dealt (it was, flat, before)', () => {
    const { pushed, dmg } = play([]);
    assert.ok(pushed, 'the orc is pushed');
    assert.equal(dmg.filter(n => n > 0).length, 1, `only the 1[W] packet lands (the count packet is 0): ${dmg.join(',')}`);
  });

  it('two allies adjacent to the pushed orc, one adjacent only to its old square: 6 damage', () => {
    // orc (6,5) is pushed to (7,5); allies at (8,5) and (8,6) are adjacent to (7,5); (5,4) is adjacent only to (6,5).
    const { pushed, dmg } = play([{ x: 8, y: 5 }, { x: 8, y: 6 }, { x: 5, y: 4 }]);
    assert.deepEqual(pushed!.to, { x: 7, y: 5, elev: 0 });
    assert.ok(dmg.includes(6), `a 6-damage packet: ${dmg.join(',')}`);
    assert.ok(!dmg.includes(9) && !dmg.includes(3), `counted after the push, not before: ${dmg.join(',')}`);
  });
});

describe('O-LEADERS — the same "for each of your allies" count on the other prod cards', () => {
  it("Warlord's Fury: 1[W] extra damage per ally adjacent to it at the end of the slide", () => {
    const fx = parseEffectText('3[W] + Strength modifier damage and you slide the target 5 squares. The target takes 1[W] extra damage for each of your allies adjacent to it at the end of the slide.', { kind: 'pc' } as never);
    assert.deepEqual(perOf(fx.effects), [{ of: 'allyAdjacentToTarget' }], JSON.stringify(fx));
    assert.ok(!(fx.notes ?? []).some(n => /for each/i.test(n)), JSON.stringify(fx.notes));
  });
  it('Crushing Despair: 5 psychic damage per ally adjacent to it', () => {
    const fx = parseEffectText("At the end of each of the target's turns, it takes 5 psychic damage for each of your allies adjacent to it. This effect ends when the target ends its turn with none of your allies adjacent to it.", { kind: 'pc' } as never);
    assert.ok(JSON.stringify(fx).includes('"allyAdjacentToTarget"'), JSON.stringify(fx));
  });
  it('the plain spelling still reads ("1 damage for each enemy adjacent to you")', () => {
    const fx = parseEffectText('1[W] + Strength modifier damage + 1 damage for each enemy adjacent to you.', { kind: 'pc' } as never);
    assert.ok(JSON.stringify(fx).includes('"enemyAdjacentToSelf"'), JSON.stringify(fx));
  });
});

describe('O-LEADERS — Bold Company: 2 extra damage per ally adjacent to the enemy you hit (its head now reads too)', () => {
  const BOLD = 'Whenever you hit an enemy and deal damage, you deal 2 extra damage to that enemy for each of your allies adjacent to it.';
  const bold = () => compileFeature({ id: 'Bold Company', name: 'Bold Company', kind: 'pathFeature', text: BOLD, level: 16 } as never, { level: 16, abilities: AB, className: 'warlord' } as never);
  it('compiles: a hit-and-deal-damage trigger whose extra damage counts the allies adjacent to the target', () => {
    const c = bold();
    assert.equal(c.verdict, 'automated', JSON.stringify(c.lines));
    assert.equal(c.triggers[0].when, 'hit');
    assert.equal(c.triggers[0].filter?.dealtDamage, true);
    assert.deepEqual(perOf(c.triggers[0].then.effects as Effect[]), [{ of: 'allyAdjacentToTarget' }]);
  });
  const swing = (allies: Array<{ x: number; y: number }>) => {
    const r = runner(encounter({ combatants: [
      pc('lord', { pos: { x: 5, y: 5, elev: 0 }, initiativeBonus: 30, level: 16, triggers: bold().triggers, powers: [mba(30, '10', { id: 'lord-mba' })] }),
      ...allies.map((p, i) => pc(`ally${i}`, { pos: { ...p, elev: 0 }, initiativeBonus: 10 - i })),
      monster('orc', { pos: { x: 6, y: 5, elev: 0 }, initiativeBonus: 0, maxHp: 300 }),
    ] }));
    r.start();
    r.d20(15);
    const ev = r.do({ type: 'Attack', actorId: 'lord', powerId: 'lord-mba', targetIds: ['orc'] });
    return evs(ev, 'DamageApplied').filter(d => d.targetId === 'orc').reduce((n, d) => n + d.amount, 0);
  };
  it('in play: alone 10, with two allies beside the orc 14', () => {
    assert.equal(swing([]), 10);
    assert.equal(swing([{ x: 7, y: 5 }, { x: 7, y: 6 }]), 14);
  });
});
