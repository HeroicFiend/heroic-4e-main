import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  canonicalizeCustomBonusStat,
  isTypedEffectStat,
  isCardFoldStat,
  isNumericEffectStat,
} from '../../packages/shared/src/rules/itemProperties.ts';
import { createContext, pushTypedStatBonus, getStackedStat } from '../../packages/shared/src/interpreter/context.ts';

// The Customize panel's manual stat-bonus form wrote friendly labels straight
// into ctx.stats where nothing read them (a "+2 Fortitude" silently did
// nothing). These lock in the canonicalization + typed routing that fixes it.

test('canonicalize map: friendly labels → real buckets', () => {
  assert.equal(canonicalizeCustomBonusStat('Fortitude'), 'Fortitude Defense');
  assert.equal(canonicalizeCustomBonusStat('Reflex'), 'Reflex Defense');
  assert.equal(canonicalizeCustomBonusStat('Will'), 'Will Defense');
  assert.equal(canonicalizeCustomBonusStat('AC'), 'AC');
  assert.equal(canonicalizeCustomBonusStat('Attack'), 'attack rolls');
  assert.equal(canonicalizeCustomBonusStat('Damage'), 'damage rolls');
  assert.equal(canonicalizeCustomBonusStat('Athletics'), 'Athletics Misc');
  assert.equal(canonicalizeCustomBonusStat('Initiative'), 'Initiative Misc');
  assert.equal(canonicalizeCustomBonusStat('Speed'), 'Speed');
  assert.equal(canonicalizeCustomBonusStat('HP'), 'Hit Points Misc');
  assert.equal(canonicalizeCustomBonusStat('Healing Surges'), 'Healing Surges');
});

test('canonicalize is idempotent and fails soft on the unknown', () => {
  assert.equal(canonicalizeCustomBonusStat('Fortitude Defense'), 'Fortitude Defense');
  assert.equal(canonicalizeCustomBonusStat('Athletics Misc'), 'Athletics Misc');
  assert.equal(canonicalizeCustomBonusStat('Nonsense'), null);
});

test('routing predicates classify each canonical bucket correctly', () => {
  // Defenses → typed pool
  assert.equal(isTypedEffectStat(canonicalizeCustomBonusStat('Fortitude')!), true);
  // Attack/damage → card fold
  assert.equal(isCardFoldStat(canonicalizeCustomBonusStat('Attack')!), true);
  assert.equal(isCardFoldStat(canonicalizeCustomBonusStat('Damage')!), true);
  // Skills / init / speed → raw numeric
  assert.equal(isNumericEffectStat(canonicalizeCustomBonusStat('Athletics')!), true);
  assert.equal(isNumericEffectStat(canonicalizeCustomBonusStat('Speed')!), true);
  // HP misc / surges are raw (not typed, not card fold)
  const hp = canonicalizeCustomBonusStat('HP')!;
  assert.equal(isTypedEffectStat(hp), false);
  assert.equal(isCardFoldStat(hp), false);
});

test('a +2 Fortitude (feat) custom bonus lands in the Fort typed pool and stacks by rule', () => {
  const ctx = createContext(1);
  const stat = canonicalizeCustomBonusStat('Fortitude')!; // 'Fortitude Defense'
  // Two feat-typed bonuses do NOT stack — highest applies.
  pushTypedStatBonus(ctx, stat, { value: 2, type: 'feat', source: 'Custom' });
  pushTypedStatBonus(ctx, stat, { value: 3, type: 'feat', source: 'A feat' });
  assert.equal(getStackedStat(ctx, stat), 3);
  // An untyped bonus stacks on top of the feat one.
  pushTypedStatBonus(ctx, stat, { value: 1, type: 'untyped', source: 'Custom' });
  assert.equal(getStackedStat(ctx, stat), 4);
});
