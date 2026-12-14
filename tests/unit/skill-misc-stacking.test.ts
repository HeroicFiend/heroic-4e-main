import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isSkillMiscStat, isTypedEffectStat } from '../../packages/shared/src/rules/itemProperties.ts';
import {
  createContext,
  pushTypedStatBonus,
  restackSkillMisc,
} from '../../packages/shared/src/interpreter/context.ts';
import { evaluateEquippedItemRules } from '../../packages/shared/src/interpreter/equipment-rules.ts';
import type { EquippedItem } from '../../packages/shared/src/interpreter/types.ts';

// Skill Misc buckets historically read the raw stats sum, which never applies
// 4e type stacking — two "+1 item to Acrobatics" sources gave +2 where
// same-type-takes-highest says +1 (parity: kaeltor12 carries Acrobat Boots
// equipped twice; CB says Acrobatics Misc 2, we said 3). These lock in the
// dual-write + finalize restack that fixes it.

test('skill Misc buckets are typed-effect stats; Initiative/HP Misc are not', () => {
  assert.equal(isSkillMiscStat('Acrobatics Misc'), true);
  assert.equal(isSkillMiscStat('Perception Misc'), true);
  assert.equal(isSkillMiscStat('Initiative Misc'), false);
  assert.equal(isSkillMiscStat('Hit Points Misc'), false);
  assert.equal(isSkillMiscStat('Acrobatics'), false);
  assert.equal(isTypedEffectStat('Acrobatics Misc'), true);
  assert.equal(isTypedEffectStat('Initiative Misc'), false);
});

test('duplicate same-type item bonuses collapse to highest on restack', () => {
  const ctx = createContext(12);
  // Acrobat Boots equipped twice — the kaeltor12 case.
  pushTypedStatBonus(ctx, 'Acrobatics Misc', { value: 1, type: 'item', source: 'Acrobat Boots' });
  pushTypedStatBonus(ctx, 'Acrobatics Misc', { value: 1, type: 'item', source: 'Acrobat Boots' });
  assert.equal(ctx.stats.get('Acrobatics Misc'), 2); // naive raw sum before finalize
  restackSkillMisc(ctx);
  assert.equal(ctx.stats.get('Acrobatics Misc'), 1); // same type → highest
});

test('different types still sum; untyped stacks with everything', () => {
  const ctx = createContext(12);
  pushTypedStatBonus(ctx, 'Acrobatics Misc', { value: 1, type: 'item', source: 'Acrobat Boots' });
  pushTypedStatBonus(ctx, 'Acrobatics Misc', { value: 1, type: 'feat', source: 'Light Step' });
  pushTypedStatBonus(ctx, 'Acrobatics Misc', { value: 2, type: 'untyped', source: 'Theme' });
  pushTypedStatBonus(ctx, 'Acrobatics Misc', { value: 1, type: 'untyped', source: 'Other' });
  restackSkillMisc(ctx);
  assert.equal(ctx.stats.get('Acrobatics Misc'), 5); // 1 item + 1 feat + (2+1) untyped
});

test('skills with no pool entries keep their raw value (defensive)', () => {
  const ctx = createContext(1);
  ctx.stats.set('Stealth Misc', 3); // raw-only write, no pool
  restackSkillMisc(ctx);
  assert.equal(ctx.stats.get('Stealth Misc'), 3);
});

test('restack is idempotent', () => {
  const ctx = createContext(12);
  pushTypedStatBonus(ctx, 'Perception Misc', { value: 2, type: 'item', source: 'Goggles A' });
  pushTypedStatBonus(ctx, 'Perception Misc', { value: 2, type: 'item', source: 'Goggles B' });
  restackSkillMisc(ctx);
  restackSkillMisc(ctx);
  assert.equal(ctx.stats.get('Perception Misc'), 2);
});

test('non-skill Misc buckets are untouched by restack', () => {
  const ctx = createContext(1);
  pushTypedStatBonus(ctx, 'Initiative Misc', { value: 2, type: 'item', source: 'A' });
  pushTypedStatBonus(ctx, 'Initiative Misc', { value: 2, type: 'item', source: 'B' });
  restackSkillMisc(ctx);
  assert.equal(ctx.stats.get('Initiative Misc'), 4); // raw sum preserved
});

// ── Item statadd evaluation (equipment-rules) ──────────────────────────────
// Sylvan Armor's "Athletics/Stealth Misc item +4" statadds were silently
// dropped (item rules only evaluated grant/textstring; the property text is
// dynamic so the parser can't cover it). Skill Misc statadds now evaluate;
// everything else (enhancement/AC/defense statadds) stays excluded.

test('equipped item skill statadds evaluate; defense/enhancement statadds stay excluded', () => {
  const ctx = createContext(21);
  const sylvan: EquippedItem = {
    internalId: 'ID_TEST_SYLVAN',
    name: 'Sylvan Armor +4',
    itemSlot: 'Armor',
    rawRules: [
      { tag: 'statadd', attrs: { name: 'Athletics Misc', type: 'item', value: '+4' } },
      { tag: 'statadd', attrs: { name: 'Stealth Misc', type: 'item', value: '+4' } },
      // Armor enhancement — applyEquipmentBonuses' job; must NOT double-apply.
      { tag: 'statadd', attrs: { name: 'Armor Class', type: 'Enhancement', value: '+4' } },
    ],
  };
  evaluateEquippedItemRules(sylvan, ctx);
  restackSkillMisc(ctx);
  assert.equal(ctx.stats.get('Athletics Misc'), 4);
  assert.equal(ctx.stats.get('Stealth Misc'), 4);
  assert.equal(ctx.stats.get('Armor Class') ?? 0, 0); // excluded
});

test('item rule + parsed property text of the same bonus dedup via stacking', () => {
  const ctx = createContext(12);
  const boots: EquippedItem = {
    internalId: 'ID_TEST_BOOTS',
    name: 'Acrobat Boots',
    itemSlot: 'Feet',
    rawRules: [{ tag: 'statadd', attrs: { name: 'Acrobatics Misc', type: 'item', value: '+1' } }],
  };
  evaluateEquippedItemRules(boots, ctx);
  // The property-text path applies the same +1 as an item-typed pool bonus.
  pushTypedStatBonus(ctx, 'Acrobatics Misc', { value: 1, type: 'item', source: 'Acrobat Boots' });
  restackSkillMisc(ctx);
  assert.equal(ctx.stats.get('Acrobatics Misc'), 1); // not 2
});
