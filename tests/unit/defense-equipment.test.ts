import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  createContext,
  applyEquipmentBonuses,
  getStackedStat,
  syncAbilityModifierStats,
  getSkillAbilityMod,
  pushTypedStatBonus,
} from '../../packages/shared/src/interpreter/context.ts';
import { evaluateEquippedItemRules } from '../../packages/shared/src/interpreter/equipment-rules.ts';
import type { EquippedItem } from '../../packages/shared/src/interpreter/types.ts';

// Locks the 2026-07-23 perfect-parity fixes: the Defensive weapon property,
// masterwork-armor defense statadds, ability-modifier stat publication, and
// skill ability substitution (Strong-Arm Tactics).

function weapon(name: string, props?: string[]): EquippedItem {
  return {
    internalId: `ID_TEST_${name.replace(/\W/g, '_').toUpperCase()}`,
    name, itemSlot: 'Weapon',
    weaponGroups: ['light blade'],
    ...(props ? { weaponProperties: props } : {}),
  };
}

test('Defensive property: +1 untyped AC while wielding a second weapon', () => {
  const ctx = createContext(21);
  ctx.equipment.mainHand = weapon('Short sword');
  ctx.equipment.offHand = weapon('Parrying dagger', ['defensive', 'off-hand']);
  applyEquipmentBonuses(ctx);
  assert.equal(getStackedStat(ctx, 'AC'), 1);
  assert.equal(getStackedStat(ctx, 'Reflex Defense'), 0); // AC only (PHB wording)
  // Untyped: stacks with a shield-typed bonus (Two-Weapon Defense feat).
  pushTypedStatBonus(ctx, 'AC', { value: 1, type: 'shield', source: 'Two-Weapon Defense' });
  assert.equal(getStackedStat(ctx, 'AC'), 2);
});

test('Defensive property needs the second weapon', () => {
  const ctx = createContext(21);
  ctx.equipment.mainHand = weapon('Parrying dagger', ['defensive', 'off-hand']);
  applyEquipmentBonuses(ctx);
  assert.equal(getStackedStat(ctx, 'AC'), 0);
});

test('masterwork armor defense statadds evaluate; enhancement/AC/Speed rules stay excluded', () => {
  const ctx = createContext(30);
  const dragonscale: EquippedItem = {
    internalId: 'ID_TEST_DRAGONSCALE', name: 'Dragonscale Armor', itemSlot: 'Armor',
    rawRules: [
      { tag: 'statadd', attrs: { name: 'Fortitude Defense', type: 'Armor', value: '+2' } },
      { tag: 'statadd', attrs: { name: 'Armor Class', type: 'Armor', value: '12' } },
      { tag: 'statadd', attrs: { name: 'Speed', type: 'Armor', value: '-1' } },
    ],
  };
  evaluateEquippedItemRules(dragonscale, ctx);
  assert.equal(getStackedStat(ctx, 'Fortitude Defense'), 2);
  assert.equal(ctx.stats.get('Armor Class') ?? 0, 0); // armorBonus field's job
  assert.equal(ctx.stats.get('Speed') ?? 0, 0);       // speedPenalty's job
});

test('neck-item enhancement defense statadds stay excluded (field-covered)', () => {
  const ctx = createContext(30);
  const badge: EquippedItem = {
    internalId: 'ID_TEST_BADGE', name: 'Badge of the Berserker +6', itemSlot: 'Neck',
    rawRules: [{ tag: 'statadd', attrs: { name: 'Fortitude Defense', type: 'Enhancement', value: '+6' } }],
  };
  evaluateEquippedItemRules(badge, ctx);
  assert.equal(getStackedStat(ctx, 'Fortitude Defense'), 0);
});

test('syncAbilityModifierStats publishes the six "<Ability> modifier" stats', () => {
  const ctx = createContext(30, { Str: 30, Cha: 9 });
  assert.equal(ctx.stats.get('Strength modifier'), 10);
  assert.equal(ctx.stats.get('Charisma modifier'), -1);
  ctx.abilities.Str = 12;
  syncAbilityModifierStats(ctx);
  assert.equal(ctx.stats.get('Strength modifier'), 1);
});

test('skill ability substitution: Ability-typed entry on the skill takes highest', () => {
  const ctx = createContext(30, { Str: 30, Cha: 10 });
  // Strong-Arm Tactics: statadd "Intimidate" type=Ability value="+Strength modifier"
  pushTypedStatBonus(ctx, 'Intimidate', { value: 10, type: 'ability', source: 'Strong-Arm Tactics' });
  assert.equal(getSkillAbilityMod(ctx, 'Intimidate', 'Cha'), 10); // Str wins
  // A worse substitute never lowers the governing mod.
  const ctx2 = createContext(1, { Str: 8, Cha: 18 });
  pushTypedStatBonus(ctx2, 'Intimidate', { value: -1, type: 'ability', source: 'Test' });
  assert.equal(getSkillAbilityMod(ctx2, 'Intimidate', 'Cha'), 4);
});
