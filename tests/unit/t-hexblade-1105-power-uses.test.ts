/**
 * 0.8.351 (T-HEXBLADE — gJcDgpSVemcIsXq3p9QW): a card with more than one use per encounter on the sheet.
 *   - `encounterUsesFor` reads the count from a feature's sentence AND from a Special usage rule the build carries on
 *     the card, and takes the larger of the two readings (never their sum — Improved Power Strike prints both);
 *   - `pressPowerUse` spends one use per press of the session "Use" button; the card reads used when the last goes;
 *   - the delve's Special-usage reader walks the grant graph and honours `requires` on element ids.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { encounterUsesFor } from '../../packages/client/src/utils/encounterUses.ts';
import { clearPowerUses, powerUsesLeft, pressPowerUse } from '../../packages/shared/src/rules/powerUses.ts';
import { requiresMet, specialUsageModifies } from '../../packages/client/src/proving/specialUsageModifies.ts';

const TWICE = 'You can use this power twice per encounter, but only once per turn.';

test('Improved Pact Weapon: the Special rule on Well of Light reads two uses, once per turn', () => {
  const u = encounterUsesFor('Well of Light', null, 5, [], [{ field: 'Special', value: TWICE, source: 'ID_WOG_HEXBLADE_CLASS_FEATURE_7' }],
    id => (id === 'ID_WOG_HEXBLADE_CLASS_FEATURE_7' ? 'Improved Pact Weapon' : null));
  assert.equal(u?.uses, 2);
  assert.equal(u?.oncePer, 'turn');
  assert.equal(u?.line?.text, '2 (1 on the card at level 5, Improved Pact Weapon: twice per encounter), only once per turn.');
});

test('Improved Power Strike prints the rule twice (sentence and modify): one extra use, not two', () => {
  const feature = { name: 'Level 3 Improved Power Strike', text: 'You gain one more use of power strike per encounter, but you can still use it only once per turn.' };
  const mod = { field: 'Special', value: 'You can use power strike twice per encounter, but only once per turn.', source: 'ID_FMP_CLASS_FEATURE_2752' };
  const u = encounterUsesFor('Power Strike', null, 5, [feature], [mod]);
  assert.equal(u?.uses, 2);
  assert.equal(u?.oncePer, 'turn');
  assert.match(u!.line!.text, /^2 \(1 on the card at level 5, \+1 Level 3 Improved Power Strike\), only once per turn\.$/);
  // Level 13: both features, the "three times" modify — still three.
  const l13 = { name: 'Level 13 Improved Power Strike', text: feature.text };
  const mod13 = { ...mod, value: 'You can use power strike three times per encounter, but only once per turn.', source: 'ID_FMP_CLASS_FEATURE_3010' };
  assert.equal(encounterUsesFor('Power Strike', null, 13, [feature, l13], [mod, mod13])?.uses, 3);
});

test('a card nothing changes has no line, and a plain card is one use', () => {
  assert.equal(encounterUsesFor('Cleave', null, 5, [{ name: 'Toughness', text: 'You gain 5 hit points per tier.' }]), null);
  const iw = encounterUsesFor('Inspiring Word', 'You can use this power twice per encounter, but only once per round.', 5, []);
  assert.equal(iw?.uses, 2);
  assert.equal(iw?.line, null);
});

test('the session Use button spends one use per press; the card reads used after the last', () => {
  let s: { powersUsed: Record<string, boolean>; powerUsesSpent?: Record<string, number> } = { powersUsed: {} };
  assert.equal(powerUsesLeft(s, 'wol', 2), 2);
  s = { ...s, ...pressPowerUse(s, 'wol', 2) };
  assert.equal(powerUsesLeft(s, 'wol', 2), 1);
  assert.equal(!!s.powersUsed.wol, false);
  s = { ...s, ...pressPowerUse(s, 'wol', 2) };
  assert.equal(powerUsesLeft(s, 'wol', 2), 0);
  assert.equal(s.powersUsed.wol, true);
  assert.deepEqual(s.powerUsesSpent, {});
  // Pressing a used card gives every use back (the correction).
  s = { ...s, ...pressPowerUse(s, 'wol', 2) };
  assert.equal(powerUsesLeft(s, 'wol', 2), 2);
  // One-use cards toggle as before.
  s = { ...s, ...pressPowerUse(s, 'cleave', 1) };
  assert.equal(s.powersUsed.cleave, true);
  // A short rest clears a partly spent card too.
  s = { ...s, ...pressPowerUse(s, 'wol', 2) };
  s = { ...s, ...clearPowerUses(s, ['wol', 'cleave']) };
  assert.deepEqual(s, { powersUsed: {}, powerUsesSpent: {} });
});

test('requires on element ids: held, not held, negated; anything else is unknown', () => {
  const has = new Set(['ID_WOG_HEXBLADE_TRAIT_PACKAGE_4', 'ID_FMP_CLASS_793']);
  assert.equal(requiresMet('ID_WOG_HEXBLADE_TRAIT_PACKAGE_4', has), true);
  assert.equal(requiresMet('ID_WOG_HEXBLADE_TRAIT_PACKAGE_1', has), false);
  assert.equal(requiresMet('!ID_WOG_HEXBLADE_TRAIT_PACKAGE_1', has), true);
  assert.equal(requiresMet('ID_FMP_CLASS_793, ID_WOG_HEXBLADE_TRAIT_PACKAGE_4', has), true);
  assert.equal(requiresMet('WearingPactBlade&WearingRod', has), null);
  assert.equal(requiresMet('Superior Implement Training (Accurate rod)', has), null);
});

test('the Special-usage reader follows the chosen pact and the level-3 grant only', () => {
  const bundle = [
    { internalId: 'ID_CLASS', name: 'Hexblade', elementType: 'Class', rules: [
      { tag: 'grant', attrs: { name: 'ID_PACT_WEAPON', type: 'Class Feature', Level: '1' } },
      { tag: 'grant', attrs: { name: 'ID_IMPROVED', type: 'Class Feature', Level: '3' } },
    ] },
    { internalId: 'ID_PACT_WEAPON', name: 'Pact Weapon', elementType: 'Class Feature', rules: [
      { tag: 'grant', attrs: { name: 'ID_WW_WEAPON', type: 'Class Feature', requires: 'ID_PACT_WW' } },
      { tag: 'grant', attrs: { name: 'ID_FEY_WEAPON', type: 'Class Feature', requires: 'ID_PACT_FEY' } },
    ] },
    { internalId: 'ID_IMPROVED', name: 'Improved Pact Weapon', elementType: 'Class Feature', rules: [
      { tag: 'modify', attrs: { name: 'ID_FEY_ENC', type: 'Power', field: 'Special', value: TWICE, requires: 'ID_PACT_FEY' } },
      { tag: 'modify', attrs: { name: 'ID_WW_ENC', type: 'Power', field: 'Special', value: TWICE, requires: 'ID_PACT_WW' } },
      { tag: 'modify', attrs: { name: 'ID_WW_ENC', type: 'Power', field: 'Special', value: TWICE, requires: 'WearingPactBlade' } },
      { tag: 'modify', attrs: { name: 'ID_WW_ENC', type: 'Power', field: 'Keywords', value: 'Radiant' } },
    ] },
  ] as never[];
  const l5 = specialUsageModifies(bundle, ['ID_CLASS', 'ID_PACT_WW'], 5);
  assert.deepEqual(l5.map(m => [m.powerKey, m.sourceName]), [['id_ww_enc', 'Improved Pact Weapon']]);
  assert.deepEqual(specialUsageModifies(bundle, ['ID_CLASS', 'ID_PACT_WW'], 2), []);
});

test('a Special usage modify is appended to the card the delve compiles, never over its own Special', async () => {
  const { applyPowerFieldModifications } = await import('../../packages/shared/src/combat/compilePcPower.ts');
  const mod = { field: 'Special', value: TWICE, usageSpecial: true, source: 'ID_WOG_HEXBLADE_CLASS_FEATURE_7' };
  assert.equal(applyPowerFieldModifications({ Hit: '2[W]' }, [mod]).Special, TWICE);
  const own = "Each time you use this power, choose acid, cold, fire, lightning, or thunder. The power's damage is that type.";
  assert.equal(applyPowerFieldModifications({ Special: own }, [mod]).Special, `${own} ${TWICE}`);
  assert.equal(applyPowerFieldModifications({ Special: TWICE }, [mod]).Special, TWICE);
  // Without the flag (a caller that has not checked the rule applies) the field is untouched, as before.
  assert.equal(applyPowerFieldModifications({ Special: own }, [{ ...mod, usageSpecial: undefined }]).Special, own);
});
