import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  hasComputedHybridPick,
  isClassFeatureGrant,
  overlayAddedOptionIds,
  overlayAddedOptions,
  mergeTalentOptions,
  rulesWithoutAbsorbedGrants,
} from '../../packages/client/src/utils/hybridTalentOptions.ts';
import {
  registerOverlayEntries,
  getOverlaysForId,
  applyHomebrewOverlays,
} from '../../packages/client/src/utils/homebrewResolve.ts';

/**
 * Hybrid Talent + homebrew overlay (Reddit).
 *
 * The feat's pick is COMPUTED from the two hybrid classes, so a `grant`
 * appended by an overlay used to be handed over silently instead of joining
 * the options. These cover the merge and, just as important, that a feat
 * with NO overlay is bit-for-bit unchanged.
 */

/** Hybrid Talent as the compendium ships it: one computed select, no grants. */
const STOCK_RULES = [
  { tag: 'select', attrs: { type: 'Class Feature', number: '1', Category: '$$HYBRID' } },
];

const STOCK_OPTIONS = [
  { id: 'ID_FMP_CLASS_FEATURE_101', name: 'Barbarian Armored Agility' },
  { id: 'ID_FMP_CLASS_FEATURE_102', name: 'Sorcerer Spell Source' },
];

const GRANT_FEATURE = {
  tag: 'grant',
  attrs: { name: 'ID_FMP_CLASS_FEATURE_999', type: 'Class Feature' },
};

function overlayEntry(id: string, targetId: string, rules: unknown[], kind = 'append') {
  return {
    id, packId: 'p1', name: `Modifies ${targetId}`, category: 'overlay',
    sourceInternalId: targetId,
    fields: { '_Overlay Target': targetId, '_Overlay Kind': kind },
    rules,
    level: null, tier: null, keywords: [], actionType: null, powerUsage: null,
    powerType: null, attackType: null, className: null, displayText: null,
    magicItemType: null, rarity: null, itemSlot: null, goldCost: null,
    shortDescription: null, printPrereqs: null, flavor: null,
    description: '', rulesText: null, createdAt: null, updatedAt: null,
  } as any;
}

test('the feat is recognized by its computed pick, not by a hard-coded id', () => {
  assert.ok(hasComputedHybridPick(STOCK_RULES as any));
  assert.ok(!hasComputedHybridPick([{ tag: 'select', attrs: { type: 'Class Feature', Category: 'ID_FMP_CLASS_3' } }] as any));
  assert.ok(!hasComputedHybridPick([]));
  assert.ok(!hasComputedHybridPick(undefined));
});

test('grant rows are read as Class Feature grants by type, or by id when untyped', () => {
  assert.ok(isClassFeatureGrant(GRANT_FEATURE as any));
  assert.ok(isClassFeatureGrant({ tag: 'grant', attrs: { name: 'ID_FMP_CLASS_FEATURE_5' } } as any));
  // A typed grant of anything else keeps its plain meaning.
  assert.ok(!isClassFeatureGrant({ tag: 'grant', attrs: { name: 'ID_FMP_POWER_5', type: 'Power' } } as any));
  assert.ok(!isClassFeatureGrant({ tag: 'statadd', attrs: { name: 'AC', value: '+1' } } as any));
  assert.ok(!isClassFeatureGrant({ tag: 'grant', attrs: {} } as any));
});

test('an overlay-added grant becomes an option, tagged homebrew, after the stock list', () => {
  const effective = [...STOCK_RULES, GRANT_FEATURE];
  const added = overlayAddedOptions(effective as any, [GRANT_FEATURE] as any,
    id => ({ ID_FMP_CLASS_FEATURE_999: 'Iron Fang' } as Record<string, string>)[id]);
  assert.deepEqual(added, [{ id: 'ID_FMP_CLASS_FEATURE_999', name: 'Iron Fang', homebrew: true }]);

  const merged = mergeTalentOptions(STOCK_OPTIONS, added);
  assert.equal(merged.length, 3);
  assert.deepEqual(merged.slice(0, 2), STOCK_OPTIONS);          // stock order kept
  assert.equal(merged[2].homebrew, true);
  assert.equal(STOCK_OPTIONS.length, 2);                        // inputs untouched
});

test('an id the class suites already offer is not duplicated', () => {
  const dupe = [{ id: 'ID_FMP_CLASS_FEATURE_101', name: 'Barbarian Armored Agility', homebrew: true }];
  const merged = mergeTalentOptions(STOCK_OPTIONS, dupe);
  assert.equal(merged.length, 2);
  assert.equal(merged[0].homebrew, undefined);
});

test('an unknown feature id still lists — as its id, never as a blank chip', () => {
  const added = overlayAddedOptions([...STOCK_RULES, GRANT_FEATURE] as any, [GRANT_FEATURE] as any, () => null);
  assert.deepEqual(added, [{ id: 'ID_FMP_CLASS_FEATURE_999', name: 'ID_FMP_CLASS_FEATURE_999', homebrew: true }]);
});

test('a feat with NO overlay is unchanged: no options added, same rules array', () => {
  assert.deepEqual(overlayAddedOptionIds(STOCK_RULES as any, []), []);
  assert.deepEqual(mergeTalentOptions(STOCK_OPTIONS, []), STOCK_OPTIONS);
  // Same ARRAY back — the store only clones the entry when something changed.
  assert.equal(rulesWithoutAbsorbedGrants(STOCK_RULES as any, []), STOCK_RULES);
});

test('overlays on OTHER entries keep their plain meaning', () => {
  // A feat without a computed pick: an appended grant is an ordinary grant.
  const plainFeat = [{ tag: 'statadd', attrs: { name: 'AC', value: '+1' } }, GRANT_FEATURE];
  assert.deepEqual(overlayAddedOptionIds(plainFeat as any, [GRANT_FEATURE] as any), []);
  assert.equal(rulesWithoutAbsorbedGrants(plainFeat as any, [GRANT_FEATURE] as any), plainFeat);
});

test('only Class Feature grants are absorbed — a granted power still lands outright', () => {
  const grantPower = { tag: 'grant', attrs: { name: 'ID_FMP_POWER_77', type: 'Power' } };
  const effective = [...STOCK_RULES, grantPower, GRANT_FEATURE];
  assert.deepEqual(overlayAddedOptionIds(effective as any, [grantPower, GRANT_FEATURE] as any),
    ['ID_FMP_CLASS_FEATURE_999']);
  const kept = rulesWithoutAbsorbedGrants(effective as any, [grantPower, GRANT_FEATURE] as any);
  assert.deepEqual(kept, [...STOCK_RULES, grantPower]);
});

test('with the overlay not merged (homebrew off) nothing is offered or dropped', () => {
  // Effective rules are the stock ones: the registry may still know the
  // overlay, but the bundle does not carry it.
  assert.deepEqual(overlayAddedOptionIds(STOCK_RULES as any, [GRANT_FEATURE] as any), []);
  assert.equal(rulesWithoutAbsorbedGrants(STOCK_RULES as any, [GRANT_FEATURE] as any), STOCK_RULES);
});

test('end to end through the overlay registry: register → merge → options', () => {
  const featEntry = { internalId: 'ID_FMP_FEAT_1366', name: 'Hybrid Talent', rules: STOCK_RULES };
  const otherFeat = { internalId: 'ID_FMP_FEAT_1', name: 'Alertness', rules: [] as unknown[] };

  registerOverlayEntries('packHT', [
    overlayEntry('o1', 'ID_FMP_FEAT_1366', [GRANT_FEATURE]),
  ]);

  const [merged, untouched] = applyHomebrewOverlays([featEntry, otherFeat] as any);
  assert.equal(merged.rules.length, 2);
  assert.equal(untouched, otherFeat);

  const ids = overlayAddedOptionIds(merged.rules as any, getOverlaysForId('ID_FMP_FEAT_1366'));
  assert.deepEqual(ids, ['ID_FMP_CLASS_FEATURE_999']);
  // The absorbed grant is not evaluated with the feat — it lands on the pick.
  assert.deepEqual(rulesWithoutAbsorbedGrants(merged.rules as any, getOverlaysForId('ID_FMP_FEAT_1366')), STOCK_RULES);

  // A character without the pack sees the stock feat and the stock options.
  registerOverlayEntries('packHT', []);
  assert.deepEqual(getOverlaysForId('ID_FMP_FEAT_1366'), []);
  const same = applyHomebrewOverlays([featEntry, otherFeat] as any);
  assert.equal(same[0], featEntry);
  assert.deepEqual(overlayAddedOptionIds(featEntry.rules as any, getOverlaysForId('ID_FMP_FEAT_1366')), []);
});
