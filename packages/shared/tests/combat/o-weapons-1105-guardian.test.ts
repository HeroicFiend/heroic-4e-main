/**
 * 0.8.351 — lane O-WEAPONS, item 3: the Guardian staff's Energized total, verified from the sheet to the delve.
 *
 * Prod ID_FMP_SUPERIOR_IMPLEMENT_109 (https://heroic4e.com/api/entries/6bc11f74-14f0-421f-8420-6467a201412e, read
 * 2026-11-05): Properties "Energized (force), Shielding"; Full Text: "Energized (force) (When you use an attack power
 * through an energized implement, you gain a +2 bonus to damage rolls if the power has the keyword that matches the
 * implement's damage type. The bonus increases to +3 at 11th level and +4 at 21st level.)". The builder's rules
 * ("+Guardian staff implement,Force:damage(Guardian staff)" and the two "+1 Guardian staff" steps) are the same bonus by
 * tier and are kept out of the sheet's buckets (equipment-rules.ts `itemCardStatName` — superior implements flow through
 * the wield-properties channel only).
 *
 * The delve does not add the bonus itself: it rolls the sheet's own damage expression (`computedDamageExpression`, the
 * workup that `implementPropertyDamageTerms` feeds). 0.8.348 left "whether the delve's card total carries it" unverified;
 * this file walks it: the property list as the compendium prints it → the sheet workup → compilePcPower → a hit at the
 * table, at heroic and paragon, and a power without the Force keyword gets nothing.
 *
 * Run: node --import tsx --test packages/shared/tests/combat/o-weapons-1105-guardian.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { weaponPropertiesFrom } from '../../src/combat/compileItemPower.js';
import { compilePcPower, type PcPowerInput } from '../../src/combat/compilePcPower.js';
import { computePowerWorkup, type PowerMathInput, type WeaponContext } from '../../src/powerMath.js';
import { createEncounter } from '../../src/combat/setup.js';
import type { AbilityKey, EncounterSetup, MonsterSetup, PcSetup, WeaponInfo } from '../../src/combat/types.js';
import { arena, evs, monster, pc, runner } from './harness.js';

const AB: Record<AbilityKey, number> = { str: 10, con: 12, dex: 14, int: 18, wis: 10, cha: 10 };
const MODS = { str: 0, con: 1, dex: 2, int: 4, wis: 0, cha: 0 };
const props = weaponPropertiesFrom({ Properties: 'Energized (force), Shielding', Group: 'Staff' }).properties.map(p => p.toLowerCase());
const staff: WeaponContext = { name: 'Guardian staff', groups: ['staff'], proficiencyBonus: 0, proficient: true, damageDice: '', enhancement: 0, isImplement: true, properties: props };

const FORCE_ORB = { keywords: ['arcane', 'force', 'implement'], attackLine: 'Intelligence vs. Reflex', hitLine: '2d8 + Intelligence modifier force damage.', attackType: 'ranged' };
const SCORCHING = { keywords: ['arcane', 'fire', 'implement'], attackLine: 'Intelligence vs. Reflex', hitLine: '1d8 + Intelligence modifier fire damage.', attackType: 'ranged' };

const workup = (level: number, power: typeof FORCE_ORB) => computePowerWorkup({ level, abilityMods: MODS, statBonuses: new Map(), stats: new Map(), weapon: null, implement: staff } as PowerMathInput, power);

function delveDamage(level: number, power: typeof FORCE_ORB, name: string): number {
  const expr = workup(level, power).damage!.expression;
  const input: PcPowerInput = {
    id: 'orb', name, usage: 'Encounter', usageRaw: 'Encounter', actionType: 'Standard Action', attackType: 'Ranged', rangeLine: 'Ranged 20',
    keywords: power.keywords.map(k => k[0].toUpperCase() + k.slice(1)), className: 'Wizard', level: 1, target: 'One creature',
    attackLine: power.attackLine, hitLine: power.hitLine, missLine: null, effectLine: null,
    computedAttackBonus: 30, computedDamageExpression: expr, targetDefense: 'Reflex', type: null,
  } as PcPowerInput;
  const def = compilePcPower(input, { level, abilities: AB }).def;
  const implement: WeaponInfo = { name: 'Guardian staff', dieExpr: '1d8', groups: ['staff'], properties: props, enhancement: 0, reach: 1, ranged: null, shielding: true };
  const combatants: Array<PcSetup | MonsterSetup> = [
    pc('wiz', { level, pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 30, abilities: AB, implement, implementResolved: true, powers: [def] }),
    monster('foe', { pos: { x: 8, y: 2, elev: 0 }, initiativeBonus: 0, maxHp: 500, powers: [] }),
  ];
  const setup: EncounterSetup = { seed: 42, battlefield: arena(12, 6), combatants, objects: [],
    options: { mode: 'delve', exploration: false, autoRolls: { saves: true, deathSaves: true, recharge: true, initiative: false }, knockOutPolicy: 'kill', reactionWindowMs: 0, autoPlayerReactions: true } };
  const r = runner(createEncounter(structuredClone(setup)));
  r.start(); r.untilTurn('wiz');
  r.d20(15); r.die(8, 4); r.die(8, 4);
  const ev = r.do({ type: 'UsePower', actorId: 'wiz', powerId: 'orb', targetIds: ['foe'] });
  return evs(ev, 'DamageApplied').find(d => d.targetId === 'foe')!.amount;
}

describe('O-WEAPONS 3 — Guardian staff: Energized (force) reaches the delve total', () => {
  it('the compendium property list reads Energized (force) and Shielding', () => {
    assert.deepEqual(props, ['energized (force)', 'shielding']);
  });

  it('the sheet workup: +2 on a Force power at 5th, +3 at 11th, +4 at 21st; nothing on a Fire power', () => {
    const term = (level: number, p = FORCE_ORB) => workup(level, p).damage!.terms.find(t => /Energized force/.test(t.label))?.value ?? 0;
    assert.equal(term(5), 2);
    assert.equal(term(11), 3);
    assert.equal(term(21), 4);
    assert.equal(term(5, SCORCHING), 0);
    assert.equal(workup(5, FORCE_ORB).damage!.expression, '2d8+6', '2d8 + Int 4 + Energized 2');
  });

  it('the delve rolls that total: 4+4 on 2d8, +4 Int, +2 Energized = 14 at 5th; +3 at 11th = 15', () => {
    assert.equal(delveDamage(5, FORCE_ORB, 'Force Orb'), 14);
    assert.equal(delveDamage(11, FORCE_ORB, 'Force Orb'), 15);
  });

  it('a Fire power through the staff: no Energized in the delve either (4 on 1d8 + 4 Int = 8)', () => {
    assert.equal(delveDamage(5, SCORCHING, 'Scorching Burst'), 8);
  });
});
