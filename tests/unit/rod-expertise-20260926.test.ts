/**
 * 0.8.322 (tracker 8zVoEiFapiFeUcCvJvof — "Rod Expertise not adding +1 AC and Reflexes"). The feat's rules read
 * `statadd AC +1 requires="WearingRod"` (and Reflex), and the mundane Rod Implement (ID_FMP_GEAR_12) grants the
 * `WearingRod` category — but the builder evaluated the feat BEFORE it evaluated the equipped items, so the flag did
 * not exist yet and the statadd was skipped for good. The category grants of the equipped items are now seeded onto
 * the context before any entry is evaluated (`seedEquipmentCategoryGrants`); the later item pass re-adds them harmlessly.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createContext, getStackedStat } from '../../packages/shared/src/interpreter/context.ts';
import { evaluateEntry } from '../../packages/shared/src/interpreter/evaluator.ts';
import { seedEquipmentCategoryGrants } from '../../packages/shared/src/interpreter/equipment-rules.ts';
import type { EntryWithRules } from '../../packages/shared/src/interpreter/types.ts';

// The feat's own rule nodes, as the production bundle carries them (2026-09-26).
const ROD_EXPERTISE: EntryWithRules = {
  internalId: 'ID_FMP_FEAT_3522', name: 'Rod Expertise', elementType: 'Feat',
  rules: [
    { tag: 'statadd', attrs: { name: 'AC', value: '+1', requires: 'WearingRod' } },
    { tag: 'statadd', attrs: { name: 'Reflex Defense', value: '+1', requires: 'WearingRod' } },
    { tag: 'statadd', attrs: { name: 'rod implement,implement:attack', type: 'Feat', value: '+1' } },
  ],
};
// The mundane rod (ID_FMP_GEAR_12): one Category grant and nothing else.
const ROD = { name: 'Rod Implement', internalId: 'ID_FMP_GEAR_12', equippedSlot: 'offHand', rawRules: [{ tag: 'grant', attrs: { name: 'WearingRod', type: 'Category' } }] };
const DAGGER = { name: 'Dagger', internalId: 'ID_FMP_WEAPON_5', rawRules: [{ tag: 'grant', attrs: { name: 'WearingOffHandLightBlade', type: 'Category' } }] };

function sheet(items: Array<Record<string, unknown>>) {
  const ctx = createContext(4);
  const seeded = seedEquipmentCategoryGrants(ctx, items as never);
  evaluateEntry(ROD_EXPERTISE, ctx);
  return { ctx, seeded };
}

test('a rod in hand: the feat\'s +1 AC and +1 Reflex land when the feat is evaluated first', () => {
  const { ctx, seeded } = sheet([ROD]);
  assert.deepEqual(seeded, ['WearingRod']);
  assert.equal(getStackedStat(ctx, 'AC'), 1);
  assert.equal(getStackedStat(ctx, 'Reflex Defense'), 1);
});

test('no rod: nothing is seeded and the two defenses stay at +0', () => {
  const { ctx, seeded } = sheet([{ ...ROD, equippedSlot: undefined }]);
  assert.deepEqual(seeded, []);
  assert.equal(getStackedStat(ctx, 'AC'), 0);
  assert.equal(getStackedStat(ctx, 'Reflex Defense'), 0);
});

test('an off-hand category is the off hand\'s own: a dagger in the main hand grants nothing, in the off hand it does', () => {
  const main = createContext(4);
  assert.deepEqual(seedEquipmentCategoryGrants(main, [{ ...DAGGER, equippedSlot: 'mainHand' }] as never), []);
  const off = createContext(4);
  assert.deepEqual(seedEquipmentCategoryGrants(off, [{ ...DAGGER, equippedSlot: 'offHand' }] as never), ['WearingOffHandLightBlade']);
  assert.ok(off.grantedNames.has('WearingOffHandLightBlade'));
});

test('an enchantment\'s and a double weapon\'s secondary-end grants are read too', () => {
  const ctx = createContext(4);
  const seeded = seedEquipmentCategoryGrants(ctx, [{
    name: 'Urgrosh', internalId: 'ID_FMP_WEAPON_99', equippedSlot: 'mainHand', rawRules: [],
    enchantment: { rawRules: [{ tag: 'grant', attrs: { name: 'WearingMagicUrgrosh', type: 'Category' } }] },
    doubleSecondary: { rawRules: [{ tag: 'grant', attrs: { name: 'WearingOffHandAxe', type: 'Category' } }] },
  }] as never);
  assert.deepEqual(seeded.sort(), ['WearingMagicUrgrosh', 'WearingOffHandAxe']);
});
