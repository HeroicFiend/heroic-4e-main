/**
 * 0.8.366 (75i0U1VC — Cincture of the Dragon Spirit (heroic tier), live entry 1c438847-…, rule
 * `Intimidate, Ability, +ABILITYMOD(Strength)`: "You can use your Strength modifier instead of your Charisma modifier when
 * making Intimidate checks"). The sheet kept Charisma: the equipped-item filter (interpreter/equipment-rules
 * `isItemSafeStatadd`) dropped an Ability-typed skill statadd, which counts on a feat (Strong-Arm Tactics, Zuoken's
 * Centering) or a class feature (Mantic Eye). Now an item's swap counts the same way, and the sheet names the ability it
 * used (utils/skillAbilityUsed → useSheetData → the skill row and its breakdown).
 *
 * Run: node --import tsx --test tests/unit/r366-r-skill-ability-swap.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createContext, getSkillAbilityMod, pushTypedStatBonus } from '../../packages/shared/src/interpreter/context.ts';
import { evaluateEquippedItemRules } from '../../packages/shared/src/interpreter/equipment-rules.ts';
import type { EquippedItem } from '../../packages/shared/src/interpreter/types.ts';
import { skillAbilityUsed } from '../../packages/client/src/utils/skillAbilityUsed.ts';
import { skillBreakdown } from '../../packages/client/src/utils/statBreakdowns.ts';

const CINCTURE: EquippedItem = {
  internalId: 'ID_FMP_MAGIC_ITEM_3792', name: 'Cincture of the Dragon Spirit (heroic tier)', itemSlot: 'Waist',
  rawRules: [{ tag: 'statadd', attrs: { name: 'Intimidate', type: 'Ability', value: '+ABILITYMOD(Strength)' } }],
};

function ctxFor(str: number, cha: number) {
  const ctx = createContext(6, { Str: str, Cha: cha });
  // The SkillRules scaffolding's own governing entry, as the real build carries it.
  pushTypedStatBonus(ctx, 'Intimidate', { value: Math.floor((cha - 10) / 2), type: 'ability', source: 'SkillRules (Ability)', conditional: null, abilityRef: 'Cha' } as never);
  return ctx;
}

test('the Cincture, equipped: Intimidate uses Str 18 (+4) over Cha 12 (+1), and says so', () => {
  const ctx = ctxFor(18, 12);
  assert.equal(getSkillAbilityMod(ctx, 'Intimidate', 'Cha'), 1, 'before the item: Charisma');
  evaluateEquippedItemRules(CINCTURE, ctx, 'waist');
  assert.equal(getSkillAbilityMod(ctx, 'Intimidate', 'Cha'), 4);
  const used = skillAbilityUsed(ctx as never, 'Intimidate', 'Cha');
  assert.deepEqual(used, { mod: 4, ability: 'Str', source: 'Cincture of the Dragon Spirit (heroic tier)' });
  const label = skillBreakdown({ name: 'Intimidate', ability: 'Cha', abilityUsed: used.ability, abilitySource: used.source, trained: true, total: 15, abilityMod: 4, trainedBonus: 5, racialBonus: 3, bgBonus: 0, halfLevel: 3, armorPenalty: 0 } as never);
  assert.match(JSON.stringify(label), /Str modifier instead of Cha \(Cincture of the Dragon Spirit \(heroic tier\)\)/);
});

test('a higher Charisma stays the ability used (the swap is the hero\'s option)', () => {
  const ctx = ctxFor(10, 18);
  evaluateEquippedItemRules(CINCTURE, ctx, 'waist');
  assert.deepEqual(skillAbilityUsed(ctx as never, 'Intimidate', 'Cha'), { mod: 4, ability: 'Cha', source: null });
});

test('a gated or situational swap is not counted on the total', () => {
  const ctx = ctxFor(18, 12);
  evaluateEquippedItemRules({ ...CINCTURE, rawRules: [{ tag: 'statadd', attrs: { name: 'Intimidate', type: 'Ability', value: '+ABILITYMOD(Strength)', condition: 'against dragons' } }] }, ctx, 'waist');
  assert.equal(getSkillAbilityMod(ctx, 'Intimidate', 'Cha'), 1);
});
