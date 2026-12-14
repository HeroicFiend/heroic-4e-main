/**
 * 0.8.349 lane B-RULES (yQP5aMeGCUlLZYIxcv60) — the delve seat's half of "armor you are not proficient with:
 * -2 to attack rolls and to Reflex" (Rules Compendium p.265).
 *
 * The seat reads the builder's derived stamp: the Reflex -2 is in the stamped defenses, and the attack -2 is an
 * unscoped all-attacks bucket (':attack') that the save stamps as a rider and the seat restores as an engine modifier
 * (ridersToModifiers). These check that the -2 reaches every attack the engine rolls — weapon and implement, melee and
 * ranged — and that the rule itself reads the categories the rows print.
 *
 * Run: npx tsx --test packages/shared/tests/combat/b-rules-1103-armor-proficiency.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { exportAttackRiders } from '../../src/rules/attackRiders.js';
import { ridersToModifiers } from '../../src/combat/featureOverrides.js';
import { compilePcPower, type PcPowerInput } from '../../src/combat/compilePcPower.js';
import { evalPredicate, type EvalContext } from '../../src/combat/modifiers.js';
import {
  armorProficiencyFor, isArmorProficient, isShieldProficient, isWeaponProficient, isNonProficiencyGate,
} from '../../src/rules/equipmentProficiency.js';
import type { AbilityKey, Combatant, Modifier, PowerDef, WeaponInfo } from '../../src/combat/types.js';
import type { TypedBonus } from '../../src/rules/types.js';

const WIZ = { str: 10, con: 12, dex: 14, int: 18, wis: 12, cha: 10 } as Record<AbilityKey, number>;
const card = (over: Partial<PcPowerInput> & { name: string }): PcPowerInput => ({
  id: over.name.toLowerCase().replace(/[^a-z0-9]+/g, '-'), name: over.name, usage: 'at-will', usageRaw: null,
  actionType: 'Standard', attackType: null, rangeLine: null, keywords: [], className: 'Wizard', level: 1,
  target: null, attackLine: null, hitLine: null, missLine: null, effectLine: null, triggerLine: null,
  specialLine: null, requirementLine: null, sustainLine: null, secondaryAttackLine: null,
  secondaryTargetLine: null, secondaryHitLine: null, secondaryMissLine: null,
  computedAttackBonus: null, computedDamageExpression: null, targetDefense: null, type: null, ...over,
});
const magicMissileLike = (): PowerDef => compilePcPower(card({
  name: 'Force Orb', attackType: 'Ranged', rangeLine: 'Ranged 20', keywords: ['Arcane', 'Force', 'Implement'],
  target: 'One creature', attackLine: 'Intelligence vs. Reflex', hitLine: '2d8 + Intelligence modifier force damage.',
}), { level: 1, abilities: WIZ, primaryAbility: 'int' }).def;
const meleeBasic = (): PowerDef => compilePcPower(card({
  name: 'Melee Basic Attack', attackType: 'Melee', rangeLine: 'Melee weapon', keywords: ['Weapon'],
  target: 'One creature', attackLine: 'Strength vs. AC', hitLine: '1[W] + Strength modifier damage.',
}), { level: 1, abilities: WIZ, primaryAbility: 'str' }).def;
const DAGGER: WeaponInfo = { name: 'Dagger', dieExpr: '1d4', groups: ['light blade'], properties: [], reach: 1, enhancement: 0 };

function attackTotal(mods: Modifier[], power: PowerDef, weapon: WeaponInfo | null): number {
  const attacker = { weapon, implement: null, conditions: [], passives: { auras: [] } } as unknown as Combatant;
  const ec = { attacker, target: null, power, attackKind: power.attack?.kind ?? 'melee', weapon, ca: false, flanking: false } as unknown as EvalContext;
  let total = 0;
  for (const m of mods) if (m.applies === 'attack' && evalPredicate(m.predicate, ec).applies === true) total += m.value;
  return total;
}

describe('0.8.349 — non-proficient armor on the delve seat', () => {
  const bucket = (): Map<string, TypedBonus[]> => new Map([
    [':attack', [{ value: -2, type: 'untyped', source: 'Chainmail (not proficient)', conditional: null }]],
  ]);

  it('the all-attacks -2 stamps as one unscoped rider and restores as a modifier on every attack', () => {
    const riders = exportAttackRiders(bucket(), null, null);
    assert.equal(riders.length, 1, JSON.stringify(riders));
    const mods = ridersToModifiers(riders);
    assert.equal(attackTotal(mods, magicMissileLike(), null), -2, 'implement power');
    assert.equal(attackTotal(mods, meleeBasic(), DAGGER), -2, 'weapon power');
  });

  it('the rule reads the categories the armor rows print', () => {
    assert.deepEqual(armorProficiencyFor('Chain'), { id: 'ID_INTERNAL_PROFICIENCY_ARMOR_PROFICIENCY_(CHAINMAIL)', name: 'Armor Proficiency (Chainmail)' });
    assert.equal(armorProficiencyFor('studded leather')?.name, 'Armor Proficiency (Studded Leather)');
    assert.equal(armorProficiencyFor('Heavy'), null, 'a class of armor names no proficiency');
    assert.equal(armorProficiencyFor(null), null, 'bardings print no category');
    const wizard = { grantedIds: new Set(['ID_INTERNAL_PROFICIENCY_ARMOR_PROFICIENCY_(CLOTH)']), grantedNames: new Set<string>() };
    assert.equal(isArmorProficient('chain', wizard), false);
    assert.equal(isArmorProficient('cloth', wizard), true);
    assert.equal(isArmorProficient('Chain, Scale or Plate', wizard), false);
    assert.equal(isArmorProficient('Cloth, Leather', wizard), true, 'any listed category');
    const nothing = { grantedIds: new Set<string>(), grantedNames: new Set<string>() };
    assert.equal(isArmorProficient('chain', nothing), null, 'no proficiency loaded: unknown, never a penalty');
  });

  it('shields: light is covered by heavy; a wizard is not proficient', () => {
    const fighter = { grantedIds: new Set(['ID_INTERNAL_PROFICIENCY_SHIELD_PROFICIENCY_(HEAVY)', 'ID_INTERNAL_PROFICIENCY_ARMOR_PROFICIENCY_(CLOTH)']), grantedNames: new Set<string>() };
    assert.equal(isShieldProficient('Light Shields', fighter), true);
    assert.equal(isShieldProficient('Heavy Shields', fighter), true);
    const wizard = { grantedIds: new Set(['ID_INTERNAL_PROFICIENCY_ARMOR_PROFICIENCY_(CLOTH)']), grantedNames: new Set<string>() };
    assert.equal(isShieldProficient('Light Shields', wizard), false);
  });

  it('weapons: by base name (sized variants ride the base) or by category', () => {
    const lookup = { grantedIds: new Set(['ID_INTERNAL_PROFICIENCY_WEAPON_PROFICIENCY_(DAGGER)']), grantedNames: new Set(['Weapon Proficiency (Parrying dagger)']) };
    assert.equal(isWeaponProficient('Parrying dagger (Large)', 'Superior Melee', lookup), true);
    assert.equal(isWeaponProficient('Cutting Wheel', 'Superior Melee', lookup), false);
    assert.equal(isWeaponProficient('Cutting Wheel', 'Superior Melee', { ...lookup, extraNames: ['Weapon Proficiency (Cutting Wheel)'] }), true);
  });

  it('the rows\' own gates are left to the rule', () => {
    assert.equal(isNonProficiencyGate('!Armor Proficiency (Chainmail)'), true);
    assert.equal(isNonProficiencyGate('!Armor Proficiency ()'), true);
    assert.equal(isNonProficiencyGate('Shield Proficiency (Light)'), false, 'the shield bonus gate is not a penalty gate');
    assert.equal(isNonProficiencyGate('Companion Class'), false);
  });
});
