/**
 * Dragonshard augments — an attached shard's rules must reach the power
 * math through the dedicated augment channel (2026-07-31):
 *   - "lightning:damage(Shard …)"  → lightning:damage bucket (keyword powers)
 *   - "implement:damage(Shard …)"  → implement:damage bucket (implement powers)
 *   - "damage rolls(Shard …)" + condition → bare :damage fold as a REMINDER
 * The normalization is scoped to this channel only — the same parenthesized
 * idiom on superior-implement rules flows through the properties channel
 * and must stay untouched (double-apply risk).
 */
import { test } from 'node:test';
import assert from 'node:assert';
import {
  createContext, evaluateAllEquippedItems, normalizeAugmentStatName,
} from '../../packages/shared/src/interpreter/index.js';
import {
  computePowerWorkup, collectConditionalReminders,
  type PowerMathInput, type PowerInfo,
} from '../../packages/shared/src/powerMath.js';

test('normalizeAugmentStatName handles all three corpus shapes', () => {
  assert.equal(
    normalizeAugmentStatName('lightning:damage(Eberron Shard of Lightning (heroic tier))'),
    'lightning:damage');
  assert.equal(
    normalizeAugmentStatName('implement:damage(Siberys Shard of the Mage (epic tier))'),
    'implement:damage');
  assert.equal(
    normalizeAugmentStatName('damage rolls(Eberron Shard of Ruin (heroic tier))'),
    ':damage');
  // Non-augment shapes pass through unchanged.
  assert.equal(normalizeAugmentStatName('Arcana Misc'), 'Arcana Misc');
  assert.equal(normalizeAugmentStatName('thunder:damage'), 'thunder:damage');
});

function ctxWithAugmentedWeapon(rules: any[]) {
  const ctx = createContext(12);
  ctx.equipment.mainHand = {
    internalId: 'ID_TEST_WEAPON',
    name: 'Longsword +3',
    itemSlot: 'mainHand',
    enhancementBonus: 3,
    weaponGroups: ['heavy blade'],
    augment: { internalId: 'ID_TEST_SHARD', name: 'Test Shard', rawRules: rules },
  };
  evaluateAllEquippedItems(ctx);
  return ctx;
}

test('lightning shard bucket applies to a lightning weapon power', () => {
  const ctx = ctxWithAugmentedWeapon([
    { tag: 'statadd', attrs: { name: 'lightning:damage(Eberron Shard of Lightning (paragon tier))', value: '+3' } },
  ]);
  assert.ok(ctx.statBonuses.get('lightning:damage'), 'bucket exists');

  const input: PowerMathInput = {
    level: 12, abilityMods: { str: 5 },
    statBonuses: ctx.statBonuses, stats: ctx.stats,
    weapon: {
      name: 'Longsword +3', groups: ['heavy blade'], proficiencyBonus: 3,
      proficient: true, damageDice: '1d8', enhancement: 3,
    },
    implement: null,
  };
  const power: PowerInfo = {
    keywords: ['weapon', 'lightning', 'primal'],
    attackLine: 'Strength vs. AC', hitLine: '2[W] + Strength modifier lightning damage.',
    attackType: 'melee',
  };
  const wu = computePowerWorkup(input, power);
  const term = wu.damage?.terms.find(t => t.label.includes('Test Shard'));
  assert.equal(term?.value, 3, 'shard +3 in lightning power damage');
});

test('conditional shard (vs objects) surfaces as a reminder, not a fold', () => {
  const ctx = ctxWithAugmentedWeapon([
    { tag: 'statadd', attrs: { name: 'damage rolls(Eberron Shard of Ruin (heroic tier))', value: '+1', condition: 'against an object' } },
  ]);
  const input: PowerMathInput = {
    level: 1, abilityMods: { str: 4 },
    statBonuses: ctx.statBonuses, stats: ctx.stats,
    weapon: {
      name: 'Longsword', groups: ['heavy blade'], proficiencyBonus: 3,
      proficient: true, damageDice: '1d8', enhancement: 0,
    },
    implement: null,
  };
  const power: PowerInfo = {
    keywords: ['weapon', 'martial'],
    attackLine: 'Strength vs. AC', hitLine: '1[W] + Strength modifier damage.',
    attackType: 'melee',
  };
  const wu = computePowerWorkup(input, power);
  assert.ok(!wu.damage?.terms.some(t => t.label.includes('Test Shard')),
    'conditional bonus is NOT folded into the number');
  const reminders = collectConditionalReminders(input, power);
  const r = reminders.find(x => x.source.includes('Test Shard'));
  assert.ok(r, 'reminder present');
  assert.equal(r!.value, 1);
  assert.match(r!.condition, /against an object/);
});

test('implement shard applies to implement powers only', () => {
  const ctx = createContext(13);
  ctx.equipment.implement = {
    internalId: 'ID_TEST_WAND',
    name: 'Wand of Accuracy +3',
    itemSlot: 'implement',
    enhancementBonus: 3,
    augment: {
      internalId: 'ID_TEST_MAGE_SHARD', name: 'Siberys Shard of the Mage (paragon tier)',
      rawRules: [{ tag: 'statadd', attrs: { name: 'implement:damage(Siberys Shard of the Mage (paragon tier))', value: '+3' } }],
    },
  };
  evaluateAllEquippedItems(ctx);
  const input: PowerMathInput = {
    level: 13, abilityMods: { int: 6 },
    statBonuses: ctx.statBonuses, stats: ctx.stats,
    weapon: null,
    implement: {
      name: 'Wand of Accuracy +3', groups: [], proficiencyBonus: 0,
      proficient: true, damageDice: '', enhancement: 3, isImplement: true,
    },
  };
  const implementPower: PowerInfo = {
    keywords: ['arcane', 'implement', 'fire'],
    attackLine: 'Intelligence vs. Reflex', hitLine: '2d6 + Intelligence modifier fire damage.',
    attackType: 'ranged',
  };
  const wu = computePowerWorkup(input, implementPower);
  const term = wu.damage?.terms.find(t => t.label.includes('Mage'));
  assert.equal(term?.value, 3, 'shard damage on implement power');

  const weaponPower: PowerInfo = {
    keywords: ['weapon', 'martial'],
    attackLine: 'Strength vs. AC', hitLine: '1[W] + Strength modifier damage.',
    attackType: 'melee',
  };
  const wu2 = computePowerWorkup({ ...input, abilityMods: { str: 4 }, weapon: {
    name: 'Longsword', groups: ['heavy blade'], proficiencyBonus: 3,
    proficient: true, damageDice: '1d8', enhancement: 0,
  } }, weaponPower);
  assert.ok(!wu2.damage?.terms.some(t => t.label.includes('Mage')),
    'implement-scoped shard does not leak onto weapon powers');
});
