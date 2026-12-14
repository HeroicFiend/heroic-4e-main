/**
 * powerMath unit tests — bucket scope tokens and basic-attack ability
 * substitution. Born from two users' monk reports
 * (2026-08-08): Ki Focus Expertise's plural "Ki Focuses implement" token
 * failed closed, and Internalize the Basic Kata's textstring channel had
 * no consumer.
 *
 * Run with: npx tsx --test packages/shared/src/__tests__/powerMath.test.ts
 */

import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';

import { bucketApplies, basicAttackAbilityStatsFromFeats, computePowerWorkup, resolveDualAttackType } from '../powerMath.js';

const KI_POWER = {
  name: 'Five Storms', className: 'Monk', keywords: ['implement', 'psionic'],
  attackType: 'close', usage: 'At-Will',
} as Parameters<typeof bucketApplies>[1];

const KI_FOCUS_WIELD = {
  name: 'Ki Focus', baseName: 'Ki Focus', groups: [], isImplement: true,
  implementTypes: ['ki focus'], handsRequired: null,
} as unknown as Parameters<typeof bucketApplies>[2];

describe('bucketApplies implement-type tokens', () => {
  it('matches the plural "ki focuses implement" token (Ki Focus Expertise)', () => {
    assert.equal(bucketApplies(['ki focuses implement', 'implement'], KI_POWER, KI_FOCUS_WIELD), true);
  });

  it('still matches the singular form', () => {
    assert.equal(bucketApplies(['ki focus implement', 'implement'], KI_POWER, KI_FOCUS_WIELD), true);
  });

  it('fails closed for a different implement type', () => {
    assert.equal(bucketApplies(['wands implement', 'implement'], KI_POWER, KI_FOCUS_WIELD), false);
  });

  it('normalizes "staves implement" onto a staff', () => {
    const staff = { ...KI_FOCUS_WIELD, implementTypes: ['staff'], groups: ['staff'] } as typeof KI_FOCUS_WIELD;
    assert.equal(bucketApplies(['staves implement', 'implement'], KI_POWER, staff), true);
  });
});

describe('resolveDualAttackType (Twin Strike with bows — 2026-09-01)', () => {
  it('resolves "Melee or Ranged weapon" to ranged with a projectile wield', () => {
    assert.equal(resolveDualAttackType('Melee or Ranged weapon', true), 'ranged');
  });

  it('resolves "Melee or Ranged weapon" to melee with a melee wield', () => {
    assert.equal(resolveDualAttackType('Melee or Ranged weapon', false), 'melee');
  });

  it('keeps single-mode types untouched', () => {
    assert.equal(resolveDualAttackType('Ranged weapon', false), 'ranged');
    assert.equal(resolveDualAttackType('Melee weapon', true), 'melee');
    assert.equal(resolveDualAttackType(null, true), null);
  });

  it('lets a ranged-scoped bucket reach a dual-mode power once resolved', () => {
    const twinStrike = {
      name: 'Twin Strike', className: 'Ranger', keywords: ['martial', 'weapon'],
      attackType: resolveDualAttackType('Melee or Ranged weapon', true), usage: 'At-Will',
    } as Parameters<typeof bucketApplies>[1];
    const greatbow = {
      name: 'Greatbow', baseName: 'Greatbow', groups: ['bow'], isImplement: false,
      handsRequired: 'Two-handed',
    } as unknown as Parameters<typeof bucketApplies>[2];
    // Bracers of Archery ("ranged:damage") and Prime Shot-style ranged scopes
    assert.equal(bucketApplies(['ranged'], twinStrike, greatbow), true);
    // Bow Expertise's bucket is attack-type independent
    assert.equal(bucketApplies(['weapon', 'bow group'], twinStrike, greatbow), true);
    // A melee twin-striker keeps ranged buckets closed
    const melee = { ...twinStrike, attackType: resolveDualAttackType('Melee or Ranged weapon', false) } as typeof twinStrike;
    assert.equal(bucketApplies(['ranged'], melee, greatbow), false);
  });
});

describe('basicAttackAbilityStatsFromFeats', () => {
  it('bridges Internalize the Basic Kata to Dex flags SCOPED to the unarmed strike', () => {
    const stats = basicAttackAbilityStatsFromFeats(['Unarmored Agility', 'Internalize the Basic Kata']);
    assert.equal(stats.get('Melee Basic Attack Ability:dex:Monk Unarmed Strike'), 1);
    assert.equal(stats.get('Melee Basic Damage Ability:dex:Monk Unarmed Strike'), 1);
  });

  it('applies Dex to the MBA only when wielding the Monk Unarmed Strike', () => {
    const stats = basicAttackAbilityStatsFromFeats(['Internalize the Basic Kata']);
    const input = (weaponName: string) => ({
      level: 1,
      abilityMods: { str: 0, con: 3, dex: 4, int: 0, wis: 1, cha: 0 },
      statBonuses: new Map(),
      stats,
      weapon: {
        name: weaponName, baseName: weaponName, groups: ['unarmed'],
        proficiencyBonus: 3, proficient: true, damageDice: '1d8', enhancement: 0,
      },
      implement: null,
    });
    const mba = {
      name: 'Melee Basic Attack', keywords: ['weapon'],
      attackLine: 'Strength vs. AC', hitLine: '1[W] + Strength modifier damage.',
      attackType: 'melee', basicAttack: 'melee' as const,
    };
    const withUnarmed = computePowerWorkup(input('Monk Unarmed Strike'), mba);
    assert.equal(withUnarmed.attack!.ability, 'Dex');
    assert.equal(withUnarmed.damage!.terms.find(t => t.label.includes('mod'))!.label, 'Dex mod');
    const withRapier = computePowerWorkup(input('Rapier'), mba);
    assert.equal(withRapier.attack!.ability, 'Str');
    assert.equal(withRapier.damage!.terms.find(t => t.label.includes('mod'))!.label, 'Str mod');
  });

  it('Melee Training no longer rides the name bridge (moved to :key ability channels)', () => {
    // The generic channel consumer (parseKeyAbilityChannels) owns Melee
    // Training now — its data carries the DMG-only channel per the 2011
    // errata. The name bridge over-granted the attack roll, so it emits
    // nothing here.
    assert.equal(basicAttackAbilityStatsFromFeats(['Melee Training (Wisdom)']).size, 0);
  });

  it('produces nothing for unrelated feats', () => {
    assert.equal(basicAttackAbilityStatsFromFeats(['Toughness']).size, 0);
  });
});
