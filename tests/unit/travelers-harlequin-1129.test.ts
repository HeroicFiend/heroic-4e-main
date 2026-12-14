/**
 * Traveler's Harlequin (OK0qE0hH — "doesn't grant a feat and the ability to choose several multiclass feats").
 * Prod's entry bundles (2026-11-29): Master of Many Paths ID_FMP_CLASS_FEATURE_2172 (the path's 11th-level feature):
 *   grant ID_INTERNAL_INTERNAL_UNLIMITED_MULTICLASS ("Unlimited Multiclass") + select Feat number=1
 *   Category="Class-Specific Multiclass". The bard's Multiclass Versatility (ID_FMP_CLASS_FEATURE_697) grants the same
 *   Unlimited Multiclass element.
 * Verified in a headless browser (human fighter 12): taking the path raises the feat count 9 → 10, the Feats step names
 * the extra feat, and "Unlimited Multiclass" is among the granted names the client sends the feat list.
 *
 * Run: node --import tsx --test tests/unit/travelers-harlequin-1129.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { restrictedFeatSlots, restrictionLabel } from '../../packages/client/src/utils/restrictedFeatSlots.ts';
import { checkFeatEligibility, hasMulticlassVersatility, type BuildContext } from '../../packages/server/src/services/builder.js';

const sel = (category: string | undefined, count = 1, extra: Record<string, unknown> = {}) => ({
  selectionType: 'Feat', category, count, sourceEntryId: 'ID_FMP_CLASS_FEATURE_2172', sourceEntryName: 'Master of Many Paths', ...extra,
});

test('a categorized feat select with no default is an extra feat of that kind', () => {
  const slots = restrictedFeatSlots([sel('Class-Specific Multiclass')], 12);
  assert.equal(slots.length, 1);
  assert.equal(slots[0].restriction, 'class-specific multiclass feat');
  assert.equal(slots[0].slotLevel, 12);
  assert.equal(restrictedFeatSlots([sel('ID_INTERNAL_CATEGORY_MULTICLASS', 2)], 11).length, 2, 'Multiclass Mastery: two');
  assert.equal(restrictionLabel('ID_INTERNAL_CATEGORY_MULTICLASS'), 'multiclass feat');
  assert.equal(restrictionLabel('Divinity'), 'divinity feat');
});

test('ordinary slots and self-filling (defaulted) selects are not counted here', () => {
  assert.equal(restrictedFeatSlots([sel(undefined)], 12).length, 0, 'an ordinary feat slot is counted by the slot reader');
  assert.equal(restrictedFeatSlots([sel('Ritual Casting', 1, { defaultChoice: 'Ritual Caster' })], 12).length, 0);
  assert.equal(restrictedFeatSlots([{ ...sel('X'), selectionType: 'Power' }], 12).length, 0);
});

const fighter = (names: string[]): BuildContext => ({
  level: 12, className: 'Fighter', classId: 'ID_FMP_CLASS_3', raceName: 'Human', trainedSkills: ['Bluff'], selectedFeatNames: [],
  multiclassTargets: ['Rogue'], classFeatureNames: names,
} as BuildContext);

test('Unlimited Multiclass (granted by Master of Many Paths) lifts the one-multiclass-class limit', () => {
  assert.equal(hasMulticlassVersatility(fighter(['Fighter', 'Combat Superiority'])), false);
  assert.equal(hasMulticlassVersatility(fighter(['Fighter', 'Master of Many Paths', 'Unlimited Multiclass'])), true);
  const refused = checkFeatEligibility('Wis 13', null, 12, { ...fighter(['Fighter']), abilities: { Wis: 14 } } as BuildContext, 'Cleric');
  assert.equal(refused.eligible, false);
  assert.match(refused.note, /Already multiclassing into Rogue/);
  const allowed = checkFeatEligibility('Wis 13', null, 12, { ...fighter(['Fighter', 'Unlimited Multiclass']), abilities: { Wis: 14 } } as BuildContext, 'Cleric');
  assert.doesNotMatch(allowed.note ?? '', /Already multiclassing/);
});

test('the store counts and lists the slot; the Feats step names it', () => {
  const store = fs.readFileSync('packages/client/src/stores/builder-v3.ts', 'utf8');
  assert.match(store, /\+ rcFree \+ restrictedFeatSlotList\.value\.length/);
  assert.match(store, /for \(const r of restrictedFeatSlotList\.value\) slots\.push\(r\)/);
  assert.match(fs.readFileSync('packages/client/src/components/builder/steps/FeatsStep.vue', 'utf8'), /data-testid="restricted-feat-slot"/);
});
